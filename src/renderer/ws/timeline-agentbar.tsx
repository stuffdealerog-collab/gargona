// Agent bar (DESIGN §4.11, §5.5): a glass pill on the timeline's toolbar row, shown only while Claude
// acts on the project — the in-app Brain (useBrain running) or an external Claude (Desktop / Code)
// whose calls are in flight or just landed. «⟲ Режу паузы · шаг 3   Пауза Esc   Взять управление   Следить».
//   Пауза            → brainStop(), the bar stays as «Claude на паузе · Продолжить» (so does Esc, or the
//                      composer's ■: the paused state follows the Brain's «stopping» phase)
//   Взять управление → brainStop(), the bar goes away and the timeline is yours
//   Следить          → the timeline scrolls to whatever Claude touches (Timeline.tsx reads it)
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, Kbd, Tooltip, usePresence, useT } from "../../renderer-next";
import { brainSend, brainStop, headLabel, useBrain } from "../brain";
import { useStore } from "../store";
import { setSnakeHidden, snakeHidden } from "./motion-prefs";
import { tm, type TlKey } from "./timeline.messages";
import { setTlUi, useTlUi } from "./timeline-state";
import { hasStepWords, stepLabel } from "./brain-steps";
import { runningStep } from "./shell-status";

/** How long the bar stays after an external Claude's last call (calls arrive in bursts). */
const HOLD_MS = 2600;

/** Engine method («timeline.splitClip») or tool («mcp__gargona__timeline_split_clip») → snake name. */
export function toolKey(name: string): string {
  const n = name.replace(/^mcp__gargona__/, "");
  if (n.startsWith("mcp__")) return n;
  return n.replace(".", "_").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

type LabKey = Extract<TlKey, `lab.${string}`>;
type PlainLab = Exclude<LabKey, "lab.gen">;

const EXACT: Record<string, PlainLab> = {
  // link markers (someone's YouTube video on the Links lane) are markers, not research
  link_marker_add: "lab.marker",
  link_marker_update: "lab.marker",
  link_marker_remove: "lab.marker",
  research_link_marker_add: "lab.marker",
  research_link_marker_update: "lab.marker",
  research_link_marker_remove: "lab.marker",
  timeline_split_clip: "lab.cut",
  timeline_split_all: "lab.cut",
  timeline_auto_cut_silence: "lab.pauses",
  media_detect_silence: "lab.findPauses",
  media_silence: "lab.findPauses",
  timeline_remove_words: "lab.words",
  timeline_remove_range: "lab.range",
  timeline_move_clip: "lab.move",
  timeline_trim_clip: "lab.trim",
  timeline_add_clip: "lab.add",
  timeline_remove_clip: "lab.remove",
  timeline_set_clip: "lab.tune",
  timeline_set_track: "lab.track",
  timeline_add_track: "lab.track",
  timeline_remove_track: "lab.track",
  timeline_add_effect: "lab.effect",
  timeline_set_effect: "lab.effect",
  timeline_remove_effect: "lab.effect",
  timeline_close_gaps: "lab.gaps",
  timeline_look: "lab.look",
  editor_screenshot: "lab.look",
  media_frames: "lab.look",
  motion_look: "lab.look",
  notes_look: "lab.look",
  media_transcribe: "lab.listen",
  timeline_transcript: "lab.readText",
  media_transcript: "lab.readText",
  media_find_text: "lab.readText",
  timeline_add_text: "lab.titles",
  captions_generate: "lab.titles",
  montage_beat_sync: "lab.beat",
  media_beats: "lab.rhythm",
  motion_create: "lab.motion",
  motion_from_template: "lab.motion",
  motion_update: "lab.motion",
  motion_export: "lab.motion",
  media_import: "lab.import",
  media_import_url: "lab.import",
  export_start: "lab.export",
  notes_resolve: "lab.notes",
  notes_add: "lab.notes",
  notes_list: "lab.notes",
  history_undo: "lab.undo",
  history_redo: "lab.undo",
  project_save: "lab.save",
  markers_add: "lab.marker",
  markers_remove: "lab.marker",
  media_detect_scenes: "lab.scenes",
  media_scenes: "lab.scenes",
};

/** Calls that change the project or look at frames: these show the bar for an external Claude
 *  (editor_screenshot is a glance at the UI, not work on the project). */
const ACTIVE = /^(timeline_|markers_|media_import|media_transcribe|media_beats|media_frames|media_detect|media_silence|media_scenes|motion_(create|from_template|update|look|export)|captions_|montage_|storyboard_(set|add|update|remove|assemble)|notes_(resolve|look)|export_start|history_|brand_set|project_settings|research_)/;

export interface AgentLabel {
  key: LabKey;
  head?: string;
  /** the step in the Brain's own words («Меняю настройки проекта»): one wording for the Brain status, the bar and the pill */
  text?: string;
}

/**
 * The step as the Brain's step cards word it: running → «Меняю настройки проекта», landed → «Изменил
 * настройки проекта». undefined when the step layer has no words for it (the bar's own label then).
 */
function stepText(name: string, input: unknown, form: "ing" | "done"): string | undefined {
  const full = name.startsWith("mcp__") ? name : name.includes(".") ? `mcp__gargona__${toolKey(name)}` : name;
  if (!hasStepWords(full)) return undefined;
  try {
    return stepLabel({ id: "", name: full, input: input && typeof input === "object" ? input : {}, status: form === "ing" ? "running" : "done" }, form);
  } catch {
    return undefined;
  }
}

export function labelFor(name: string): AgentLabel {
  const k = toolKey(name);
  const m = k.match(/^mcp__(.+?)__/);
  if (m) return { key: "lab.gen", head: headLabel(m[1]) };
  if (EXACT[k]) return { key: EXACT[k] };
  if (k.startsWith("storyboard_")) return { key: "lab.plan" };
  if (k.startsWith("research_") || k.startsWith("youtube_") || k.startsWith("telegram_") || k.startsWith("channel_") || k.startsWith("web_")) return { key: "lab.research" };
  if (k.startsWith("playback_")) return { key: "lab.seek" };
  if (/^(editor_|project_|heads_|gargona_|refs_|motion_(templates|get)|brand_)/.test(k)) return { key: "lab.read" };
  return { key: "lab.work" };
}

export interface ClaudeFocus {
  /** changes with every new action (so a repeat of the same target still follows) */
  key: string;
  clipId?: string;
  time?: number;
}

export interface AgentStatus {
  active: boolean;
  /** the in-app Brain runs (Pause / Take over can stop it) */
  inApp: boolean;
  label: AgentLabel;
  step: number;
  focus: ClaudeFocus | null;
}

function focusOf(id: string, input: any): ClaudeFocus | null {
  if (!input || typeof input !== "object") return null;
  const clipId = typeof input.clipId === "string" ? input.clipId : Array.isArray(input.clipIds) && typeof input.clipIds[0] === "string" ? input.clipIds[0] : undefined;
  const time = typeof input.time === "number" ? input.time : typeof input.start === "number" ? input.start : undefined;
  return clipId || time !== undefined ? { key: id, clipId, time } : null;
}

/** What Claude is doing right now, from the Brain and from external clients' activity. */
export function useAgentStatus(): AgentStatus {
  const running = useBrain((s) => s.running);
  const lastTool = useBrain((s) => s.lastTool);
  // the same «шаг N» as the toolbar pill (steps that changed something, plus the one running)
  const step = useBrain((s) => (s.running && s.turnId && s.lastTool ? runningStep(s.messages) : 0));
  const activity = useStore((s) => s.activity);
  const clients = useStore((s) => s.clients);
  const [now, setNow] = useState(() => Date.now());

  const external = useMemo(() => {
    let last: (typeof activity)[number] | undefined;
    let count = 0;
    let prevAt = 0;
    for (const e of activity) {
      if (e.source !== "claude" || e.client === "Gargona Brain" || !ACTIVE.test(toolKey(e.method))) continue;
      count = prevAt && e.at - prevAt > HOLD_MS ? 1 : count + 1;
      prevAt = e.at;
      last = e;
    }
    const busy = clients.find((c) => c.name !== "Gargona Brain" && (c.busy || 0) > 0 && c.lastMethod && ACTIVE.test(toolKey(c.lastMethod)));
    return { last, count, busy };
  }, [activity, clients]);

  const extUntil = external.last ? external.last.at + HOLD_MS : 0;
  useEffect(() => {
    if (!extUntil || extUntil <= Date.now()) return;
    const id = window.setTimeout(() => setNow(Date.now()), extUntil - Date.now() + 30);
    return () => window.clearTimeout(id);
  }, [extUntil]);

  if (running) {
    return {
      active: true,
      inApp: true,
      label: lastTool ? { ...labelFor(lastTool.name), text: stepText(lastTool.name, lastTool.input, "ing") } : { key: "lab.think" },
      step,
      focus: lastTool ? focusOf(lastTool.id, lastTool.input) : null,
    };
  }
  const extActive = !!external.busy || (!!external.last && now < extUntil && Date.now() < extUntil);
  if (extActive) {
    const method = external.busy?.lastMethod || external.last?.method || "";
    const t = external.last?.target;
    // a call in flight reads in the present; one that already landed in the past («Добавил клип»)
    const inFlight = !!external.busy;
    return {
      active: true,
      inApp: false,
      label: { ...labelFor(method), text: stepText(method, inFlight ? undefined : t, inFlight ? "ing" : "done") },
      step: external.count,
      focus: external.last && t?.clipId ? { key: external.last.id, clipId: t.clipId } : null,
    };
  }
  return { active: false, inApp: false, label: { key: "lab.work" }, step: 0, focus: null };
}

export function AgentBar({ status, onTakeOver }: { status: AgentStatus; onTakeOver: () => void }) {
  const t = useT();
  const m = tm.useT();
  const follow = useTlUi((s) => s.follow);
  const pausedAt = useTlUi((s) => s.pausedAt);
  const pausedTurn = useTlUi((s) => s.pausedTurn);
  const turnId = useBrain((s) => s.turnId);
  const phase = useBrain((s) => s.phase);
  const running = useBrain((s) => s.running);
  const paused = !status.active && pausedAt > 0;
  const presencePref = useStore((s) => s.prefs.presence);
  const hidden = snakeHidden(presencePref);
  const stopping = status.inApp && phase === "stopping";
  /** «Взять управление» stops Claude without leaving «Продолжить» behind */
  const takeover = useRef(false);

  // Any stop of the in-app Brain (the bar's Пауза, double Esc, the composer's ■) leaves «Продолжить».
  useEffect(() => {
    if (phase !== "stopping" || !running) return;
    if (!takeover.current) setTlUi({ pausedAt: Date.now(), pausedTurn: turnId });
    takeover.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, running]);
  const show = status.active || paused;
  const { mounted, state } = usePresence(show, 140);

  // A new turn clears the paused state.
  useEffect(() => {
    if (pausedAt && status.inApp && turnId && turnId !== pausedTurn) setTlUi({ pausedAt: 0, pausedTurn: null });
  }, [status.inApp, turnId, pausedAt, pausedTurn]);

  // while the bar fades out it keeps the last step it showed
  const shown = useRef<{ label: AgentLabel; step: number; inApp: boolean }>({ label: status.label, step: status.step, inApp: status.inApp });
  if (status.active) shown.current = { label: status.label, step: status.step, inApp: status.inApp };
  const view = shown.current;

  if (!mounted) return null;
  // «Скрыть змею» (note 27 §2.3, WCAG 2.2.2): one click in the Claude line; then «Змея скрыта · Показать»
  const snakeBtn = hidden ? (
    <span className="tl-agentbar-snake" data-snake-hidden="">
      <span className="tl-agentbar-note">{m("agent.snakeHidden")}</span>
      <button type="button" className="tl-agentbar-btn" data-snake-show="" onClick={() => setSnakeHidden(false)}>
        {m("agent.showSnake")}
      </button>
    </span>
  ) : (
    <Tooltip label={m("agent.hideSnakeTip")}>
      <button type="button" className="tl-agentbar-btn" data-snake-hide="" onClick={() => setSnakeHidden(true)}>
        {m("agent.hideSnake")}
      </button>
    </Tooltip>
  );
  const label = view.label.text || (view.label.key === "lab.gen" ? m("lab.gen", { head: view.label.head || "" }) : m(view.label.key as PlainLab));
  const followBtn = (
    <Tooltip label={m("agent.followTip")}>
      <button type="button" className="tl-agentbar-btn" aria-pressed={follow} onClick={() => setTlUi({ follow: !follow })}>
        <i className="tl-check" aria-hidden="true" />
        {t("agentbar.follow")}
      </button>
    </Tooltip>
  );
  return (
    <div className="tl-agentbar" role="region" aria-label={m("agent.region")} data-state={state} data-paused={paused || undefined}>
      <Icon name="nest" size={16} className="tl-agentbar-glyph" />
      {paused ? (
        <>
          <span className="tl-agentbar-text">{m("agent.paused")}</span>
          <i className="tl-agentbar-sep" aria-hidden="true" />
          <Tooltip label={m("agent.resumeTip")}>
            <button
              type="button"
              className="tl-agentbar-btn"
              data-strong=""
              onClick={() => {
                setTlUi({ pausedAt: 0, pausedTurn: null });
                void brainSend(m("agent.resumePrompt"));
              }}
            >
              <Icon name="play" size={14} />
              {t("agentbar.resume")}
            </button>
          </Tooltip>
          <button type="button" className="tl-agentbar-x" aria-label={m("agent.close")} onClick={() => setTlUi({ pausedAt: 0, pausedTurn: null })}>
            <Icon name="close" size={14} />
          </button>
        </>
      ) : (
        <>
          <span className="tl-agentbar-text" title={stopping ? m("agent.stopping") : label}>
            <span className="tl-agentbar-label">{stopping ? m("agent.stopping") : label}</span>
            {view.step > 0 && !stopping && <span className="tl-agentbar-step"> · {m("agent.step", { n: view.step })}</span>}
          </span>
          <i className="tl-agentbar-sep" aria-hidden="true" />
          {view.inApp && (
            <>
              <Tooltip label={m("agent.pauseTip")} kbd="Esc">
                <button type="button" className="tl-agentbar-btn" disabled={stopping} onClick={() => void brainStop()}>
                  {t("agentbar.pause")}
                  <Kbd>Esc</Kbd>
                </button>
              </Tooltip>
              <Tooltip label={m("agent.takeoverTip")}>
                <button
                  type="button"
                  className="tl-agentbar-btn"
                  onClick={() => {
                    takeover.current = true;
                    setTlUi({ pausedAt: 0, pausedTurn: null, follow: false });
                    void brainStop();
                    onTakeOver();
                  }}
                >
                  {t("agentbar.takeover")}
                </button>
              </Tooltip>
            </>
          )}
          {followBtn}
          {snakeBtn}
        </>
      )}
    </div>
  );
}
