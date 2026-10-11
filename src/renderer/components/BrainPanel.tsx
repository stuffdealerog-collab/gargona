import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActivityEntry } from "../../shared/types";
import { brainLogin, brainReset, brainRetry, brainSend, brainStop, brainUndoReset, brainUnqueue, toolLabel, useBrain, type BrainMessage, type ModelInfo, type ToolItem } from "../brain";
import { Ic } from "./Icons";
import { affectedRange, hideInk, showInk } from "./InkLayer";
import Markdown from "./Markdown";
import { humanActivity } from "./ActivityPopover";
import { fmtTime, getState, seek, setPrefs, setState, toast, useStore } from "../store";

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
  ToolSearch: Ic.search,
  WebSearch: Ic.search,
  WebFetch: Ic.link,
  Read: Ic.file,
  Glob: Ic.search,
  Grep: Ic.search,
  Write: Ic.file,
  Edit: Ic.file,
  Bash: Ic.wand,
  PowerShell: Ic.wand,
};

/** Icon for calls to other heads. */
function foreignIcon(name: string) {
  if (/image/i.test(name)) return Ic.image;
  if (/elevenlabs/i.test(name)) return Ic.mic;
  if (/tripo|blender/i.test(name)) return Ic.cube;
  if (/higgsfield|video/i.test(name)) return Ic.film;
  if (/fl[-_]?studio|music/i.test(name)) return Ic.music;
  return Ic.heads;
}

const secs = (ms: number) => (ms < 10000 ? `${(ms / 1000).toFixed(1)} s` : ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

function argsOf(t: ToolItem): string {
  const i = t.input || {};
  const n = t.name.replace(/^mcp__gargona__/, "");
  const fps = getState().project?.fps || 30;
  if (t.status === "denied") return "not allowed";
  if (n === "media_detect_silence") return `${i.noiseDb ?? -30} dB · ≥${i.minDuration ?? 0.5} s`;
  if (n === "timeline_remove_words") return (i.words || []).join(", ");
  if (n === "media_frames") return `${i.count || (i.times || []).length || 6} frames`;
  if (n === "timeline_add_text") return `${fmtTime(i.start ?? 0, fps)}–${fmtTime((i.start ?? 0) + (i.duration ?? 3), fps)}`;
  if (n === "timeline_auto_cut_silence") return `≥${i.minDuration ?? 0.6} s`;
  if (n === "export_start") return i.preset || "youtube";
  if (n === "timeline_add_effect") return i.type || "";
  if (n === "ToolSearch") return String(i.query || "").replace(/^select:/, "").split(",").length > 1 ? `${String(i.query).replace(/^select:/, "").split(",").length} tools` : "";
  return "";
}

/** Short "key: value" lines for a tool's input. */
function summarize(input: any): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input)
    .slice(0, 12)
    .map(([k, v]) => {
      const s = typeof v === "string" ? v : JSON.stringify(v);
      return `${k}: ${s.length > 160 ? `${s.slice(0, 160)}…` : s}`;
    })
    .join("\n");
}

function useTick(on: boolean, ms = 500) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => tick((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [on, ms]);
}

function ChipDetail({ t }: { t: ToolItem }) {
  const [full, setFull] = useState(false);
  const result = t.result || "";
  const long = result.length > 700;
  const copy = () =>
    navigator.clipboard.writeText(`${t.name}\n${JSON.stringify(t.input, null, 2)}${result ? `\n\n${result}` : ""}`).then(
      () => toast("Copied"),
      () => toast("Could not copy", "error"),
    );
  return (
    <div className="chip-detail">
      {t.note && <div className="chip-note">{t.note}</div>}
      {!!t.images?.length && (
        <div className="chip-thumbs">
          {t.images.map((p) => (
            <img key={p} src={window.gargona.mediaUrl(p)} alt="Frame Claude looked at" onClick={() => window.gargona.showItem(p)} title="Show in folder" />
          ))}
        </div>
      )}
      {summarize(t.input) && <pre className="chip-args">{summarize(t.input)}</pre>}
      {result && <pre className="chip-result">{full || !long ? result : `${result.slice(0, 700)}…`}</pre>}
      <div className="chip-actions">
        {typeof (t.input?.time ?? t.input?.start) === "number" && (
          <button className="btn-text s20" onClick={() => seek(Number(t.input.time ?? t.input.start))}>
            Go to {fmtTime(Number(t.input.time ?? t.input.start), getState().project?.fps || 30)}
          </button>
        )}
        {long && (
          <button className="btn-text s20" onClick={() => setFull(!full)}>
            {full ? "Show less" : "Show full"}
          </button>
        )}
        <button className="btn-text s20" onClick={copy}>
          Copy
        </button>
      </div>
    </div>
  );
}

const Chip = memo(function Chip({ t }: { t: ToolItem }) {
  const [open, setOpen] = useState(false);
  useTick(t.status === "running");
  const Icon = TOOL_ICON[t.name.replace(/^mcp__gargona__/, "")] || (t.name.startsWith("mcp__gargona__") ? Ic.link : foreignIcon(t.name));
  const elapsed = t.status === "running" ? (t.startedAt ? secs(Date.now() - t.startedAt) : "") : t.startedAt && t.endedAt ? secs(t.endedAt - t.startedAt) : "";
  const args = argsOf(t);
  const hover = (on: boolean) => {
    const r = affectedRange(t.input);
    if (on && r) showInk(r.start, r.end, true);
    else if (!on) hideInk();
  };
  const stateLabel = t.status === "denied" ? "Not allowed" : t.status === "stopped" ? "Stopped" : t.status === "error" ? "Failed" : t.status === "running" ? "Running" : "Done";
  return (
    <>
      <button className={`chip ${t.status}`} aria-expanded={open} data-tool-id={t.id} onClick={() => setOpen(!open)} onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} title={`${stateLabel} · ${toolLabel(t)}`}>
        <span className="state">{t.status === "done" ? <Ic.check size={12} /> : t.status === "error" || t.status === "denied" ? <Ic.close size={12} /> : null}</span>
        <Icon size={14} />
        <span className="label">{toolLabel(t)}</span>
        {args && <span className="args">{args}</span>}
        <span className="elapsed">{elapsed}</span>
      </button>
      {open && <ChipDetail t={t} />}
    </>
  );
});

function ErrorCard({ m }: { m: BrainMessage }) {
  const loggedIn = useBrain((s) => s.loggedIn);
  const signingIn = useBrain((s) => s.signingIn);
  const copy = () => navigator.clipboard.writeText(m.detail || m.error || "").then(() => toast("Error copied"), () => {});
  const switchModel = (model: string, label: string) => {
    setPrefs({ model });
    toast(`The Brain now uses ${label}`);
  };
  if (m.auth) {
    return (
      <div className="turn-error">
        <div>{loggedIn ? "You are signed in now." : signingIn ? "Waiting for you to finish signing in in the browser…" : "Claude Code needs you to sign in to your Claude account."}</div>
        <div className="turn-actions">
          {!loggedIn && (
            <button className="btn-primary s20" onClick={async () => toast((await brainLogin()).message)}>
              {signingIn ? "Open sign-in again" : "Sign in"}
            </button>
          )}
          {m.retryPrompt && (
            <button className={loggedIn ? "btn-primary s20" : "btn-text s20"} onClick={() => brainRetry(m)}>
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="turn-error" role="alert">
      <div>{m.error}</div>
      <div className="turn-actions">
        {m.retryPrompt && (
          <button className="btn-text s20" onClick={() => brainRetry(m)}>
            Retry
          </button>
        )}
        {m.errorKind === "too_long" && (
          <button className="btn-text s20" onClick={() => brainReset()}>
            New thread
          </button>
        )}
        {(m.errorKind === "too_long" || m.errorKind === "overloaded" || m.errorKind === "rate_limit") && getState().prefs.model !== "sonnet" && (
          <button className="btn-text s20" onClick={() => switchModel("sonnet", "Sonnet")}>
            Switch to Sonnet
          </button>
        )}
        {(m.detail || m.error) && (
          <button className="btn-text s20" onClick={copy}>
            Copy error
          </button>
        )}
      </div>
    </div>
  );
}

function footerOf(m: BrainMessage): { text: string; title: string } | null {
  if (!m.done || m.error || m.auth) return null;
  const parts: string[] = [];
  // What the creator waited: from sending to the end of the turn (Claude Code's own duration_ms leaves
  // out its start-up, so a cold turn would look faster than it was).
  const waited = m.endedAt && m.at && m.endedAt >= m.at ? m.endedAt - m.at : m.durationMs;
  if (waited) parts.push(secs(waited));
  const tools = m.items.filter((i) => i.type === "tool").length;
  if (tools) parts.push(`${tools} tool${tools > 1 ? "s" : ""}`);
  if (typeof m.costUsd === "number" && m.costUsd > 0) parts.push(m.costUsd < 0.01 ? "<$0.01" : `$${m.costUsd.toFixed(2)}`);
  if (m.model) parts.push(m.model);
  if (!parts.length) return null;
  const u = m.usage;
  const title = [u ? `Tokens: ${(u.input + u.cacheRead + u.cacheWrite).toLocaleString()} in (${u.cacheRead.toLocaleString()} from cache) · ${u.output.toLocaleString()} out` : "", m.durationMs && m.durationMs !== waited ? `Claude Code worked ${secs(m.durationMs)} of it` : ""].filter(Boolean).join(" · ");
  return { text: parts.join(" · "), title };
}

function TurnImpl({ m, live }: { m: BrainMessage; live: boolean }) {
  const time = new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (m.role === "user") {
    return (
      <div className={`turn user${m.failed ? " failed" : ""}`}>
        <div className="cap">YOU · {time}</div>
        <div className="body">{m.text}</div>
        {m.failed && (
          <div className="turn-error small">
            <span>Not sent: {m.error}</span>
            <button className="btn-text s20" onClick={() => brainRetry(m)}>
              Retry
            </button>
          </div>
        )}
      </div>
    );
  }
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
  const text = m.items
    .filter((i) => i.type === "text")
    .map((i) => (i as any).text)
    .join("\n\n");
  const footer = footerOf(m);
  const copy = () => navigator.clipboard.writeText(text).then(() => toast("Reply copied"), () => {});
  return (
    <div className="turn assistant" data-turn-id={m.turnId}>
      <div className="cap">
        {live && <span className="dot claude" />}
        CLAUDE · {time}
        {m.stopped ? " · stopped" : m.error ? " · failed" : ""}
        {text && !live && (
          <button className="btn-icon s20 turn-copy" onClick={copy} title="Copy reply" aria-label="Copy reply">
            <Ic.file size={12} />
          </button>
        )}
      </div>
      {blocks.map((b, i) =>
        b.type === "text" ? (
          <Markdown key={i} className="prose" text={b.text} streaming={!!b.streaming && live} />
        ) : (
          <div key={i} className="sidenote">
            {b.items.map((t) => (
              <Chip key={t.id} t={t} />
            ))}
          </div>
        ),
      )}
      {live && !m.items.length && <p className="prose muted">Thinking…</p>}
      {m.stopped && (
        <div className="turn-note">
          Stopped by you{m.endedAt ? ` · ${secs(m.endedAt - m.at)}` : ""}
          {m.retryPrompt && (
            <button className="btn-text s20" onClick={() => brainRetry(m)}>
              Retry
            </button>
          )}
        </div>
      )}
      {(m.error || m.auth) && !live && <ErrorCard m={m} />}
      {m.error && live && <div className="turn-error">{m.error}</div>}
      {footer && (
        <div className="turn-foot" title={footer.title}>
          {footer.text}
        </div>
      )}
    </div>
  );
}

const Turn = memo(TurnImpl);

/** Turns synthesized from Claude Desktop actions (activity entries from external clients). */
function DesktopTurns({ entries }: { entries: ActivityEntry[] }) {
  const project = useStore((s) => s.project);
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
                <span className="label">{humanActivity(e, project)}</span>
              </span>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function NowBar() {
  const running = useBrain((s) => s.running);
  const status = useBrain((s) => s.status);
  const tools = useBrain((s) => s.runningTools);
  const turnId = useBrain((s) => s.turnId);
  const startedAt = useBrain((s) => s.messages.find((m) => m.role === "assistant" && m.turnId === s.turnId)?.at);
  useTick(running, 1000);
  if (!running) return null;
  const last = tools[tools.length - 1];
  const label = last ? `${toolLabel(last)}${tools.length > 1 ? ` · +${tools.length - 1} more` : ""}` : status || "Thinking…";
  return (
    <div className="now" onClick={() => (last ? document.querySelector(`[data-tool-id="${last.id}"]`) : document.querySelector(`[data-turn-id="${turnId}"]`))?.scrollIntoView({ block: "center" })}>
      <span className="ring" />
      <span className="now-label">{label}</span>
      <span className="spacer" />
      {startedAt && <span className="status">{secs(Math.max(0, Date.now() - startedAt))}</span>}
    </div>
  );
}

function ModelPicker() {
  const prefs = useStore((s) => s.prefs);
  const models = useBrain((s) => s.models);
  const list: ModelInfo[] = models.length ? models : [{ value: "", label: "Default", effort: true, effortLevels: [] }];
  const cur = list.find((m) => m.value === prefs.model);
  const options = cur || !prefs.model ? list : [...list, { value: prefs.model, label: prefs.model, effort: true, effortLevels: [] }];
  // Aliases (always the latest of a family) first; pinned versions in their own group.
  const aliases = options.filter((m) => !/^claude-/.test(m.value));
  const pinned = options.filter((m) => /^claude-/.test(m.value));
  const nameOf = (m: ModelInfo) => {
    if (m.value) return m.label;
    const same = list.find((x) => x.value && x.resolved && x.resolved === m.resolved);
    return same ? `Default (${same.label})` : "Default";
  };
  const effortOk = !cur || cur.effort;
  const levels = cur?.effortLevels.length ? cur.effortLevels : ["low", "medium", "high", "xhigh", "max"];
  return (
    <span className="brain-opts">
      <label className="opt" title={cur?.description ? `${nameOf(cur)}: ${cur.description}` : "Model the Brain runs on (your Claude subscription)"}>
        <select value={prefs.model} onChange={(e) => setPrefs({ model: e.target.value })} aria-label="Model">
          {aliases.map((m) => (
            <option key={m.value || "default"} value={m.value}>
              {nameOf(m)}
            </option>
          ))}
          {pinned.length > 0 && (
            <optgroup label="Other versions">
              {pinned.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {effortOk && (
        <label className="opt" title="How long Claude thinks before it acts">
          <select value={levels.includes(prefs.effort) ? prefs.effort : ""} onChange={(e) => setPrefs({ effort: e.target.value as any })} aria-label="Effort">
            <option value="">Effort: auto</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                Effort: {l}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="opt" title="Studio: Gargona, what your creative heads make (images, voice, music, video, 3D), reading this project's files, web search, and pages you link. Full access: also running code in Blender or Godot, other files and pages, writing files and running commands. Delete, account, payment, publishing, messaging, mail, drive, calendar, database and deploy tools are never used.">
        <select value={prefs.autonomy} onChange={(e) => setPrefs({ autonomy: e.target.value as any })} aria-label="Autonomy">
          <option value="studio">Studio</option>
          <option value="full">Full access</option>
        </select>
      </label>
    </span>
  );
}

export default function BrainPanel() {
  const messages = useBrain((s) => s.messages);
  const running = useBrain((s) => s.running);
  const authError = useBrain((s) => s.authError);
  const loggedIn = useBrain((s) => s.loggedIn);
  const signingIn = useBrain((s) => s.signingIn);
  const cliPath = useBrain((s) => s.cliPath);
  const queue = useBrain((s) => s.queue);
  const sending = useBrain((s) => s.sending);
  const announce = useBrain((s) => s.announce);
  const resetAt = useBrain((s) => s.resetAt);
  const rateLimit = useBrain((s) => s.rateLimit);
  const clients = useStore((s) => s.clients);
  const install = useStore((s) => s.install);
  const bridge = useStore((s) => s.bridge);
  const activity = useStore((s) => s.activity);
  const selection = useStore((s) => s.selection);
  const playhead = useStore((s) => s.playhead);
  const project = useStore((s) => s.project);
  const [draft, setDraft] = useState("");
  const [include, setInclude] = useState({ selection: true, playhead: true });
  const [undoUntil, setUndoUntil] = useState(0);
  const composerDraft = useStore((s) => s.composerDraft);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  useEffect(() => {
    if (!composerDraft) return;
    setDraft(composerDraft.text);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      ta?.focus();
      ta?.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [composerDraft?.nonce]);
  const [busyInstall, setBusyInstall] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const external = clients.filter((c) => c.name !== "Gargona Brain");
  const desktopEntries = useMemo(() => activity.filter((e) => e.source === "claude" && e.client !== "Gargona Brain" && e.at >= resetAt && !/^playback\.|^selection\.|^editor\./.test(e.method)), [activity, resetAt]);

  // Merge in-app turns and desktop turns chronologically. Turns are memoized: only the live one re-renders.
  const lastId = messages[messages.length - 1]?.id;
  const items = useMemo(() => {
    const out: { at: number; el: React.ReactElement }[] = messages.map((m) => ({ at: m.at, el: <Turn key={m.id} m={m} live={running && m.id === lastId && m.role === "assistant" && !m.done} /> }));
    if (desktopEntries.length) {
      const groups: ActivityEntry[][] = [];
      for (const e of desktopEntries) {
        const g = groups[groups.length - 1];
        if (g && e.at - g[g.length - 1].at < 30000) g.push(e);
        else groups.push([e]);
      }
      for (const g of groups) out.push({ at: g[0].at, el: <DesktopTurns key={`d${g[0].id}`} entries={g} /> });
    }
    return out.sort((a, b) => a.at - b.at).map((x) => x.el);
  }, [messages, running, desktopEntries, lastId]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    };
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  const empty = !messages.length && !desktopEntries.length;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // The welcome screen reads from the top; a conversation follows its newest line.
    if (empty) el.scrollTop = 0;
    else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [items, empty]);

  // The composer grows with its text (up to the CSS max-height).
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
  }, [draft]);

  const submit = async () => {
    const p = draft.trim();
    if (!p || sendingRef.current) return;
    if (!running && sending) return;
    sendingRef.current = true;
    setDraft("");
    stick.current = true;
    try {
      const r = await brainSend(p, { include });
      if (r.queued) toast("Queued: it goes out when Claude finishes");
    } finally {
      sendingRef.current = false;
      setInclude({ selection: true, playhead: true });
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      void submit();
    }
  };

  const newThread = async () => {
    await brainReset();
    setUndoUntil(Date.now() + 8000);
    setTimeout(() => setUndoUntil(0), 8200);
    taRef.current?.focus();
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
  const fps = project?.fps || 30;
  const lastMsg = messages[messages.length - 1];
  const authShownInTurn = !!lastMsg && lastMsg.role === "assistant" && !!lastMsg.auth;
  const usage = rateLimit && Math.max(rateLimit.fiveHour || 0, rateLimit.sevenDay || 0, rateLimit.utilization || 0);

  return (
    <div className="brain">
      {(messages.length > 0 || (usage && usage >= 0.8)) && (
        <div className="brain-head">
          <span className="brain-title">{project?.name ? `Conversation · ${project.name}` : "Conversation"}</span>
          {usage && usage >= 0.8 ? <span className="brain-usage" title="Your Claude subscription usage in the current window">{`${Math.round(usage * 100)}% of your Claude limit used`}</span> : null}
          <span className="spacer" />
          {messages.length > 0 && (
            <button className="btn-text s20" onClick={newThread} disabled={sending} title="Start a new conversation for this project (the current one is kept on disk)">
              <Ic.plus size={12} /> New thread
            </button>
          )}
        </div>
      )}
      <div className="thread" ref={listRef}>
        {undoUntil > Date.now() && !messages.length && (
          <div className="turn system">
            New thread started.
            <button className="btn-text s20" onClick={() => (brainUndoReset() ? setUndoUntil(0) : toast("Nothing to undo"))}>
              Undo
            </button>
          </div>
        )}
        {empty && (
          <div className="welcome">
            <h2>What are we making?</h2>
            <p>Claude edits, animates and generates here: it sees every frame, hears every word, writes motion graphics and calls your connected heads for images, voice, music, video and 3D.</p>
            <div className="prompts">
              {prompts.map((s) => (
                <button
                  key={s}
                  className="prompt"
                  onClick={() => {
                    setDraft(s);
                    requestAnimationFrame(() => taRef.current?.focus());
                  }}
                  disabled={!connected}
                >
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
        {(authError || loggedIn === false) && !authShownInTurn && cliPath && (
          <div className="turn system error">
            {signingIn ? "Finish signing in in the browser; Gargona notices when you are done." : "Sign in to Claude to use the Brain."}
            <button className="btn-text" onClick={async () => toast((await brainLogin()).message)}>
              {signingIn ? "Open sign-in again" : "Sign in"}
            </button>
          </div>
        )}
      </div>
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      <NowBar />
      <div className={`composer ${running ? "working" : ""}`}>
        {(queue.length > 0 || selection.length > 0 || cliPath) && (
          <div className="ctx-row">
            {include.playhead && (
              <span className="ctx" title="Claude sees where the playhead is">
                Playhead {fmtTime(playhead, fps)}
                <button className="x btn-icon" onClick={() => setInclude({ ...include, playhead: false })} aria-label="Leave the playhead out">
                  <Ic.close size={12} />
                </button>
              </span>
            )}
            {selection.length > 0 && include.selection && (
              <span className="ctx" title="Claude sees which clips are selected">
                {selection.length} clip{selection.length > 1 ? "s" : ""} selected
                <button className="x btn-icon" onClick={() => setInclude({ ...include, selection: false })} aria-label="Leave the selection out">
                  <Ic.close size={12} />
                </button>
              </span>
            )}
            {queue.map((q) => (
              <span key={q.id} className="ctx queued" title={q.text}>
                Queued: {q.text.length > 32 ? `${q.text.slice(0, 32)}…` : q.text}
                <button className="x btn-icon" onClick={() => brainUnqueue(q.id)} aria-label="Remove from the queue">
                  <Ic.close size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={taRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onFocus={() => {
            // Start the Claude Code process while the creator types: the first answer comes ~5 s sooner.
            if (!cliPath || running) return;
            const p = getState().prefs as any;
            window.gargona.brain.warm?.({ model: p.model ?? "", effort: p.effort ?? "", autonomy: p.autonomy ?? "studio" }).catch(() => {});
          }}
          placeholder={!cliPath ? "Set up Claude to start…" : running ? "Claude is working. Type the next message: it goes out when Claude finishes" : "Ask Claude… (Enter sends, Shift+Enter adds a line)"}
          rows={2}
          aria-label="Message to Claude"
        />
        <div className="composer-row">
          {cliPath ? <ModelPicker /> : <span className="spacer" />}
          <span className="spacer" />
          {running && draft.trim() && (
            <button className="send" onClick={() => void submit()} aria-label="Queue message" title="Queue: send when Claude finishes">
              <Ic.send size={14} />
            </button>
          )}
          {running ? (
            <button className="stop" onClick={() => brainStop()} title="Stop Claude" aria-label="Stop" />
          ) : cliPath ? (
            <button className="send" onClick={() => void submit()} disabled={!draft.trim() || sending} aria-label="Send">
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
            <dd>{cliPath ? `installed${install?.claudeCodeInstalled ? " · registered" : ""}${loggedIn === false ? " · not signed in" : loggedIn ? " · signed in" : ""}` : "not installed"}</dd>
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
              <button
                className="btn-text"
                onClick={() => {
                  navigator.clipboard.writeText("npm install -g @anthropic-ai/claude-code");
                  toast("Command copied");
                }}
              >
                Copy install command
              </button>
            )}
            {cliPath && loggedIn === false && (
              <button className="btn-text" onClick={async () => toast((await brainLogin()).message)}>
                Sign in to Claude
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
