// Ctrl+K command palette (DESIGN §4.12): run editor actions by name, jump to clips, add media at the
// playhead, open recent projects, or send the line to Claude. 640 px, top at 18vh, solid --bg-2,
// grouped results (Недавние · Действия · Клипы · Медиа · Проекты), the last row is always
// «Спросить Claude: “…”» (Tab jumps to it), a footer with the keys and a tip for the last command.
// Esc clears the query, then closes. Keys typed here never reach the editor's shortcuts.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { deleteSelection, focusComposer, importMedia, saveProject, saveProjectAs, splitAtPlayhead } from "../App";
import { brainSend, brainStop, getBrain } from "../brain";
import { Icon, Kbd, Shortcut, fmt, getLang, getResolvedTheme, setUiPrefs, useT, withThemeReveal, type IconName } from "../../renderer-next";
import type { TrackKind } from "../../shared/types";
import { draftToBrain, getState, projectDuration, rpc, seek, select, setPlaying, setPrefs, setState, toast } from "../store";
import { goHome } from "../shell/nav";
import { pm } from "../ws/dialogs.messages";
import { defaultSpeechLanguage, silenceMinSeconds } from "../ws/settings-sections";
import { setTimeMode, timeMode } from "../ws/time";
import { openSettings } from "./SettingsDialog";
import "../ws/dialogs.css";

/** Human time in the UI language (0:12,3 / 0:12.3). */
const fmtHuman = (sec: number, o: { tenths?: boolean } = {}) => fmt.formatTimeHuman(getLang(), Math.max(0, sec), o.tenths !== false);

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
  if (c) toast(t ? pm.t("toast.newTrack", { name: m.name, track: t.name }) : pm.t("toast.newTrackNoName", { name: m.name }));
  return c;
}

type Group = "recent" | "actions" | "clips" | "media" | "projects" | "claude";
type CmdKey = Parameters<typeof pm.t>[0];

interface Cmd {
  id: string;
  label: string;
  /** English label: a Russian UI still finds «Разрезать» by typing "split" */
  alias?: string;
  hint?: string;
  keys?: string;
  icon: IconName;
  run: () => void | Promise<unknown>;
}

interface Row {
  key: string;
  group: Group;
  label: string;
  hint?: string;
  keys?: string;
  icon: IconName;
  ask?: boolean;
  cmdId?: string;
  run: () => void | Promise<unknown>;
}

interface ProjectCard {
  path: string;
  name: string;
  modifiedAt: number;
  openedAt?: number;
}

const RECENT_KEY = "gargona.palette.recent";
const TIP_KEY = "gargona.palette.tip";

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
    localStorage.setItem(TIP_KEY, id);
  } catch {
    /* storage unavailable: recents are a convenience */
  }
}

function lastTipId(): string | null {
  try {
    return localStorage.getItem(TIP_KEY);
  } catch {
    return null;
  }
}

function commands(t: ReturnType<typeof useT>): Cmd[] {
  const s = getState();
  const fps = s.project?.fps || 30;
  const dur = projectDuration(s.project);
  const lang = getLang();
  const L = (k: CmdKey, params?: Record<string, string | number>) => (pm.t as (k: string, p?: unknown) => string)(k, params);
  const en = (k: CmdKey, params?: Record<string, string | number>) => (pm.translate as (l: "en", k: string, p?: unknown) => string)("en", k, params);
  const withAudio = () => {
    const p = getState().project;
    if (!p) return [];
    const ids = new Set<string>();
    for (const tr of p.tracks) for (const c of tr.clips) if (c.mediaId && p.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids];
  };
  const pro = timeMode(s.prefs) === "pro";
  const dark = getResolvedTheme().theme === "dark";
  const silence = silenceMinSeconds();
  const c = (id: string, label: CmdKey, icon: IconName, run: Cmd["run"], extra: Partial<Cmd> = {}, params?: Record<string, string | number>): Cmd => ({ id, label: L(label, params), alias: lang === "en" ? undefined : en(label, params), icon, run, ...extra });
  const density = (d: "s" | "m" | "l") => () => {
    setUiPrefs({ density: d });
    setPrefs({ density: d });
  };
  const layouts = (["edit", "create", "review", "motion"] as const).filter((l) => l !== s.prefs.layout);
  const layoutIcon: Record<string, IconName> = { edit: "layoutEdit", create: "layoutCreate", review: "layoutReview", motion: "layoutMotion" };
  const list: Cmd[] = [
    c("play", s.playing ? "cmd.pause" : "cmd.play", s.playing ? "pause" : "play", () => setPlaying(!getState().playing), { keys: "Space" }),
    c("split", "cmd.split", "scissors", splitAtPlayhead, { keys: "S" }),
    c("ripple", "cmd.ripple", "ripple", () => deleteSelection(true), { keys: "Shift+Del" }),
    c("delete", "cmd.delete", "trash", () => deleteSelection(false), { keys: "Del" }),
    c("selectall", "cmd.selectall", "check", () => select(s.project?.tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.clips.map((x) => x.id)) || []), { keys: "Ctrl+A" }),
    c("deselect", "cmd.deselect", "close", () => select([]), { keys: "Esc" }),
    c("gaps", "cmd.gaps", "gaps", () => rpc("timeline.closeGaps", {})),
    c("text", "cmd.text", "type", () => rpc("timeline.addText", { content: pm.t("title.text"), start: getState().playhead, duration: 4 }), { keys: "T" }),
    c("marker", "cmd.marker", "marker", () => rpc("markers.add", { time: getState().playhead, label: pm.t("marker.label", { n: (getState().project?.markers.length || 0) + 1 }) }), { keys: "M" }),
    c("note", "cmd.note", "notePin", () => setState({ noteMode: true, playing: false }), { keys: "N" }),
    c("silence", "cmd.silence", "strike", () => rpc("timeline.autoCutSilence", { minDuration: silence }), { hint: L("cmd.silence.hint", { s: fmt.withUnit(lang, silence, t("unit.s"), 1) }) }),
    c(
      "transcribe",
      "cmd.transcribe",
      "quote",
      async () => {
        setPrefs({ voicesTab: "transcript", voicesCollapsed: false });
        const language = getState().project?.speechLanguage || defaultSpeechLanguage();
        for (const id of withAudio()) await rpc("media.transcribe", { mediaId: id, ...(language ? { language } : {}) });
      },
      { hint: L("cmd.transcribe.hint") },
    ),
    c("import", "cmd.import", "download", () => importMedia(), { keys: "Ctrl+I" }),
    c("transcript", "cmd.transcript", "text", () => setPrefs({ voicesTab: "transcript", voicesCollapsed: false }), { keys: "Ctrl+Shift+T" }),
    c("brain", "cmd.brain", "coil", () => focusComposer(), { keys: "Ctrl+Shift+J" }),
    c("board", "cmd.board", "board", () => setPrefs({ voicesTab: "board", voicesCollapsed: false }), { hint: L("cmd.board.hint") }),
    c("heads", "cmd.heads", "heads", () => setPrefs({ voicesTab: "heads", voicesCollapsed: false }), { hint: L("cmd.heads.hint") }),
    c("voices", s.prefs.voicesCollapsed ? "cmd.voices.show" : "cmd.voices.hide", "panelLeft", () => setPrefs({ voicesCollapsed: !getState().prefs.voicesCollapsed }), { keys: "Ctrl+J" }),
    c("side", s.prefs.sideCollapsed ? "cmd.side.show" : "cmd.side.hide", "panelRight", () => setPrefs({ sideCollapsed: !getState().prefs.sideCollapsed }), { keys: "Ctrl+\\" }),
    c("undo", "cmd.undo", "undo", () => rpc("history.undo"), { keys: "Ctrl+Z" }),
    c("redo", "cmd.redo", "redo", () => rpc("history.redo"), { keys: "Ctrl+Y" }),
    c("start", "cmd.start", "skipStart", () => seek(0), { keys: "Home" }),
    c("end", "cmd.end", "skipEnd", () => seek(projectDuration(getState().project)), { keys: "End", hint: fmtHuman(dur) }),
    c("prevframe", "cmd.prevframe", "stepBack", () => seek(getState().playhead - 1 / fps), { keys: "Left" }),
    c("nextframe", "cmd.nextframe", "stepFwd", () => seek(getState().playhead + 1 / fps), { keys: "Right" }),
    c("zoomin", "cmd.zoomin", "zoomIn", () => setState({ pps: Math.min(600, getState().pps * 1.25) }), { keys: "+" }),
    c("zoomout", "cmd.zoomout", "zoomOut", () => setState({ pps: Math.max(2, getState().pps / 1.25) }), { keys: "−" }),
    c("fit", "cmd.fit", "fit", fitTimeline, { keys: "Shift+Z" }),
    ...layouts.map((l) => c(`layout-${l}`, "cmd.layout", layoutIcon[l], () => setPrefs({ layout: l }), { keys: `Ctrl+${["edit", "create", "review", "motion"].indexOf(l) + 1}` }, { l: t(`layout.${l}`) })),
    c("mode", s.prefs.agentMode === "plan" ? "cmd.mode.do" : "cmd.mode.plan", s.prefs.agentMode === "plan" ? "doMode" : "plan", () => setPrefs({ agentMode: getState().prefs.agentMode === "plan" ? "do" : "plan" })),
    ...(getBrain().running ? [c("stop", "cmd.stopClaude", "stop", () => brainStop(), { hint: L("cmd.stopClaude.keys") })] : []),
    ...(["s", "m", "l"] as const).filter((d) => d !== s.prefs.density).map((d) => c(`density-${d}`, "cmd.density", "rowHeight", density(d), {}, { d: t(`density.${d}`) })),
    c("theme", dark ? "cmd.theme.light" : "cmd.theme.dark", dark ? "sun" : "moon", () => withThemeReveal(() => setUiPrefs({ theme: dark ? "light" : "dark" }))),
    c("timecode", pro ? "cmd.time.human" : "cmd.time.pro", "clock", () => setTimeMode(pro ? "human" : "pro")),
    c("save", "cmd.save", "check", saveProject, { keys: "Ctrl+S" }),
    c("saveas", "cmd.saveAs", "file", () => saveProjectAs(), { keys: "Ctrl+Shift+S" }),
    c("keys", "cmd.keysSheet", "keyboard", () => setState({ showShortcuts: true }), { keys: "?" }),
    c("export", "cmd.export", "export", () => setState({ showExport: true }), { keys: "Ctrl+E" }),
    c("settings", "cmd.settings", "settings", () => openSettings(), { keys: "Ctrl+," }),
    c("project", "cmd.project", "film", () => openSettings("project")),
    c("shortcuts", "cmd.shortcuts", "keyboard", () => openSettings("shortcuts")),
    c("vtrack", "cmd.vtrack", "trackVideo", () => rpc("timeline.addTrack", { kind: "video" })),
    c("atrack", "cmd.atrack", "trackAudio", () => rpc("timeline.addTrack", { kind: "audio" })),
    c("ttrack", "cmd.ttrack", "trackText", () => rpc("timeline.addTrack", { kind: "text" })),
    c("log", "cmd.log", "list", () => setState({ showActivity: true })),
    c("home", "cmd.home", "home", () => goHome(), { keys: "Ctrl+Shift+H" }),
  ];
  return list;
}

/** Shift+Z (the editor's own formula): the whole sequence fits the timeline. */
function fitTimeline() {
  const dur = projectDuration(getState().project);
  if (!dur) return;
  const tl = document.querySelector<HTMLElement>(".ws-tl");
  const head = (tl && parseFloat(getComputedStyle(tl).getPropertyValue("--head-w"))) || 160;
  const w = (tl?.clientWidth || window.innerWidth - 220) - head - 48;
  if (w > 40) setState({ pps: Math.max(2, Math.min(600, w / dur)) });
}

const WORD_SPLIT = /[\s:·/()“”"«»„-]+/;
const WORD_GAP = /[\s:·/()“”"«»„-]/;

/**
 * How well a query matches a label: 4 the label starts with it, 3 one of its words does, 2 it sits
 * inside the label (3+ letters). A loose subsequence (1) only for 4+ letters, starting at the first
 * letter of a word, with the letters close together: «раз» never finds «Кадр назад».
 */
function score(q: string, label: string): number {
  const l = label.toLowerCase();
  if (l.startsWith(q)) return 4;
  if (l.split(WORD_SPLIT).some((w) => w.startsWith(q))) return 3;
  if (q.length >= 3 && l.includes(q)) return 2;
  if (q.length < 4) return 0;
  for (let s = 0; s < l.length; s++) {
    if (l[s] !== q[0] || (s > 0 && !WORD_GAP.test(l[s - 1]))) continue;
    let i = 1;
    let k = s + 1;
    for (; k < l.length && i < q.length; k++) if (l[k] === q[i]) i++;
    if (i === q.length && k - s <= Math.ceil(q.length * 1.6)) return 1;
  }
  return 0;
}

export default function CommandStrip({ onClose }: { onClose: () => void }) {
  const t = useT();
  const tp = pm.useT();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  const listId = useId();
  const all = useMemo(() => commands(t), [t]);
  const recent = useMemo(loadRecent, []);
  const tip = useMemo(() => {
    const id = lastTipId();
    return all.find((c) => c.id === id && c.keys) || null;
  }, [all]);
  // Another modal (Export, Settings, the keys sheet, a confirm) is open: the palette never stacks over
  // it (§4.7). App toggles the palette on Ctrl+K before it looks at dialogs, so the palette guards too.
  const [blocked] = useState(() => {
    const s = getState();
    return !!(s.showExport || s.showSettings || s.showShortcuts) || !!document.querySelector('.g-scrim:not([data-state="closed"])');
  });
  const text = q.replace(/^>\s*/, "").trim();
  const askMode = q.startsWith(">") || text.split(/\s+/).length > 4;
  const query = text.toLowerCase();

  // Recent projects for «Проекты» (loaded once; the list is small).
  useEffect(() => {
    let live = true;
    void rpc<{ projects: ProjectCard[] }>("projects.list", {}, { silent: true }).then((r) => live && r?.projects && setProjects(r.projects));
    return () => {
      live = false;
    };
  }, []);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const s = getState();
    const current = s.project?.path || "";
    const cmdRow = (c: Cmd, group: Group): Row => ({ key: `c:${c.id}:${group}`, group, label: c.label, hint: c.hint, keys: c.keys, icon: c.icon, cmdId: c.id, run: () => (saveRecent(c.id), c.run()) });
    const projectRow = (p: ProjectCard): Row => ({
      key: `p:${p.path}`,
      group: "projects",
      label: tp("open", { name: p.name }),
      hint: p.path === current ? tp("hint.current") : fmt.formatRelative(getLang(), p.openedAt || p.modifiedAt),
      icon: "projects",
      run: async () => {
        if (p.path === current) return;
        await rpc("projects.saveNow", {}, { silent: true });
        await rpc("project.open", { path: p.path });
      },
    });
    if (!askMode) {
      if (!query) {
        const rec = recent.map((id) => all.find((c) => c.id === id)).filter(Boolean) as Cmd[];
        for (const c of rec) out.push(cmdRow(c, "recent"));
        for (const c of all) if (!rec.includes(c)) out.push(cmdRow(c, "actions"));
        for (const p of projects.filter((x) => x.path !== current).slice(0, 4)) out.push(projectRow(p));
      } else {
        all
          .map((c) => ({ c, s: Math.max(score(query, c.label), c.alias ? score(query, c.alias) - 0.5 : 0) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .forEach((x) => out.push(cmdRow(x.c, "actions")));
        // Clips first: going to a clip changes nothing, so it is the safe Enter for a typed name.
        const clips = (s.project?.tracks || [])
          .flatMap((tr) => tr.clips.map((c) => ({ c, tr })))
          .map((x) => ({ ...x, s: score(query, x.c.name) }))
          .filter((x) => x.s > 1)
          .sort((a, b) => b.s - a.s || a.c.start - b.c.start)
          .slice(0, 6);
        const clipRows: Row[] = clips.map(({ c, tr }) => ({
          key: `k:${c.id}`,
          group: "clips",
          label: tp("goto", { name: c.name }),
          hint: tp("hint.clip", { track: tr.name, time: fmtHuman(c.start) }),
          icon: tr.kind === "audio" ? "trackAudio" : tr.kind === "text" ? "trackText" : "film",
          run: () => {
            select([c.id]);
            seek(c.start);
          },
        }));
        const media = (s.project?.media || [])
          .map((m) => ({ m, s: score(query, m.name) }))
          .filter((x) => x.s > 1)
          .sort((a, b) => b.s - a.s)
          .slice(0, 6);
        const mediaRows: Row[] = media.map(({ m }) => {
          const kind = m.kind === "image" ? tp("kind.photo") : m.kind === "motion" ? tp("kind.motion") : m.hasVideo ? tp("kind.video", { time: fmtHuman(m.duration, { tenths: false }) }) : tp("kind.audio", { time: fmtHuman(m.duration, { tenths: false }) });
          return {
            key: `m:${m.id}`,
            group: "media",
            label: tp("add", { name: m.name }),
            hint: tp("hint.media", { kind }),
            icon: m.kind === "image" ? "image" : m.kind === "motion" ? "trackMotion" : m.hasVideo ? "film" : "music",
            run: () => placeAtPlayhead(m.id),
          };
        });
        // A typed name: clips (safe) before commands, then media and projects.
        const actions = out.splice(0, out.length);
        const best = actions[0] && score(query, actions[0].label) >= 3;
        if (best) out.push(...actions, ...clipRows);
        else out.push(...clipRows, ...actions);
        out.push(...mediaRows);
        const projs = projects
          .map((p) => ({ p, s: score(query, p.name) }))
          .filter((x) => x.s > 1)
          .sort((a, b) => b.s - a.s)
          .slice(0, 4);
        for (const { p } of projs) out.push(projectRow(p));
      }
    }
    // The key that reaches this row: Enter when it is the only/first choice, Tab (then Enter) otherwise.
    if (text) out.push({ key: "ask", group: "claude", label: tp("ask", { text }), icon: "coil", keys: askMode || !out.length ? "Enter" : "Tab", ask: true, run: () => askClaude(text) });
    return out;
  }, [all, recent, askMode, query, text, projects, tp]);

  useEffect(() => {
    if (blocked) {
      onClose();
      return;
    }
    prevFocus.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      const el = prevFocus.current;
      if (el && el.isConnected && el !== document.body) el.focus?.({ preventScroll: true });
    };
  }, []);
  // A sentence for Claude starts on the Claude row; a command search starts on the best match.
  // Both run in one commit; the clamp is a functional update, so it never puts back a stale index
  // over the reset (↓↓, then typing «split» selects «Split at playhead», not «Ask Claude»).
  useEffect(() => setIdx(askMode ? rows.length - 1 : 0), [query, askMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setIdx((i) => Math.min(i, Math.max(0, rows.length - 1))), [rows.length]);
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
    } else if (e.key === "PageDown") {
      e.preventDefault();
      setIdx((i) => Math.min(rows.length - 1, i + 8));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 8));
    } else if (e.key === "Tab") {
      e.preventDefault();
      const ask = rows.findIndex((r) => r.ask);
      if (ask >= 0) setIdx(ask);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.nativeEvent.isComposing) return;
      const r = rows[Math.min(idx, rows.length - 1)];
      if (r) void runRow(r);
    }
  };

  const groupLabel: Record<Group, string> = {
    recent: tp("group.recent"),
    actions: tp("group.actions"),
    clips: tp("group.clips"),
    media: tp("group.media"),
    projects: tp("group.projects"),
    claude: tp("group.claude"),
  };

  // Rows grouped for role="group" sections, keeping the flat index for keyboard selection.
  const sections: { group: Group; items: { r: Row; i: number }[] }[] = [];
  rows.forEach((r, i) => {
    const last = sections[sections.length - 1];
    if (last && last.group === r.group) last.items.push({ r, i });
    else sections.push({ group: r.group, items: [{ r, i }] });
  });
  const active = rows[Math.min(idx, rows.length - 1)];
  const optId = (i: number) => `${listId}-o${i}`;

  if (blocked) return null;
  return createPortal(
    <div className="cmdk-scrim" onMouseDown={onClose}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label={tp("aria")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="cmdk-input" data-ask={askMode || undefined}>
          <Icon name={askMode ? "coil" : "search"} size={18} className="cmdk-input-icon" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setIdx(0);
            }}
            onKeyDown={onKey}
            placeholder={tp("ph")}
            spellCheck={false}
            aria-label={tp("ph")}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active ? optId(Math.min(idx, rows.length - 1)) : undefined}
          />
          {askMode && <span className="cmdk-mode">{tp("mode.ask")}</span>}
          <Kbd className="cmdk-esc">Esc</Kbd>
        </div>
        <div className="cmdk-list" ref={listRef} role="listbox" id={listId} aria-label={tp("aria")}>
          {sections.map((sec, si) => (
            <div key={`${sec.group}-${si}`} role="group" aria-labelledby={`${listId}-g${si}`} className="cmdk-group">
              <div className="cmdk-group-label" id={`${listId}-g${si}`} role="presentation">
                {groupLabel[sec.group]}
              </div>
              {sec.items.map(({ r, i }) => (
                <div
                  key={r.key}
                  id={optId(i)}
                  data-idx={i}
                  role="option"
                  aria-selected={i === idx}
                  className="cmdk-row"
                  data-ask={r.ask || undefined}
                  onMouseMove={() => i !== idx && setIdx(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void runRow(r)}
                >
                  <Icon name={r.icon} size={16} className="cmdk-row-icon" />
                  <span className="cmdk-row-label">{r.label}</span>
                  {r.hint && <span className="cmdk-row-hint">{r.hint}</span>}
                  <span className="cmdk-spacer" />
                  {r.keys && <Shortcut combo={r.keys} className="cmdk-row-keys" />}
                </div>
              ))}
            </div>
          ))}
          {!rows.length && <div className="cmdk-empty">{tp("empty")}</div>}
        </div>
        <div className="cmdk-foot" aria-hidden="true">
          <FootKey k="Enter">{active?.ask ? tp("foot.ask") : tp("foot.run")}</FootKey>
          <FootKey k="Up" k2="Down">
            {tp("foot.move")}
          </FootKey>
          {text && !active?.ask && <FootKey k="Tab">{tp("foot.ask")}</FootKey>}
          <FootKey k="Esc">{q ? tp("foot.back") : t("common.close")}</FootKey>
          <span className="cmdk-spacer" />
          {tip && <span className="cmdk-tip">{tp("tip", { label: tip.label, keys: tip.keys!.replace(/\+/g, " + ") })}</span>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FootKey({ k, k2, children }: { k: string; k2?: string; children: ReactNode }) {
  return (
    <span className="cmdk-foot-key">
      <Shortcut combo={k} />
      {k2 && <Shortcut combo={k2} />}
      <span>{children}</span>
    </span>
  );
}
