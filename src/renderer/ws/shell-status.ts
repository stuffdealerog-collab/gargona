// What the toolbar tells about Claude and the heads (DESIGN §5.5, §3.10):
//   useClaudeStatus() — the status pill: «Claude думает…», «Claude монтирует · шаг 3», «Claude смотрит
//   кадры», «Ждёт вашего одобрения», «Готово · N правок» (fades after 4 s), «Не получилось — открыть»,
//   and Claude Desktop / Claude Code working through the bridge (clients[].busy).
//   useCrown() — one tick per connected head around the nest mark, lilac while that head works.
import { useEffect, useRef, useState } from "react";
import type { CrownState } from "../../renderer-next";
import { getBrain, useBrain, type BrainMessage, type ToolItem } from "../brain";
import { useStore, type HeadInfo } from "../store";
import { usePresenceState } from "./presence-state";

export type StatusKind = "thinking" | "editing" | "looking" | "studying" | "waiting" | "done" | "failed" | "signin" | "external";

export interface ClaudeStatus {
  kind: StatusKind;
  /** editing: the step number; done: edits made */
  n?: number;
  /** external: the client's name */
  name?: string;
}

const strip = (name: string) => name.replace(/^mcp__gargona__/, "");
const LOOK = /^(timeline_look|motion_look|notes_look|media_frames|editor_screenshot)$/;
const STUDY = /^(channel_style|youtube_|telegram_|web_research|research_|media_analyze_style)/;
/** Reads: they look, list or report, but change nothing. */
const READ = /(^|_)(get|list|status|look|frames|screenshot|transcript|guide|templates|recent_activity|focus|probe|beats|detect_scenes|detect_silence|find_text)$|^(ToolSearch|Read|Glob|Grep|WebSearch|WebFetch)$/;
/** External client calls that only look at frames. */
const LOOK_METHOD = /^(timeline\.look|motion\.look|notes\.look|media\.frames)$/;
/** Calls that neither change nor inspect the work (status polls, the editor's own plumbing). */
const PASSIVE_METHOD = /^editor\.|\.(get|list|status|summary|capabilities|guide|templates|root)$|^(playback\.report|selection\.set)$/;

function lastAssistant(messages: BrainMessage[]): BrainMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") return messages[i];
  return undefined;
}

function tools(m: BrainMessage | undefined): ToolItem[] {
  return (m?.items || []).filter((i): i is ToolItem => i.type === "tool");
}

/** Edits a finished turn made (tool calls that change the project). */
export function editCount(m: BrainMessage | undefined): number {
  return tools(m).filter((t) => t.status === "done" && t.name.startsWith("mcp__gargona__") && !READ.test(strip(t.name))).length;
}

/** Steps of the running turn that changed something (the pill's «шаг N»). */
function doneSteps(m: BrainMessage | undefined): number {
  return tools(m).filter((t) => t.status === "done" && !READ.test(strip(t.name))).length;
}

/** The running turn's step number: the toolbar pill and the timeline's agent bar say the same «шаг N». */
export function runningStep(messages: BrainMessage[]): number {
  return doneSteps(lastAssistant(messages)) + 1;
}

/**
 * Claude answered a «План» request and waits for «Запустить» (the newest message is that finished
 * reply): «Ждёт вашего одобрения» until the creator runs, revises or asks something else (§5.5, §5.6).
 */
function planWaiting(messages: BrainMessage[]): boolean {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant" || !last.done || last.error || last.stopped || last.auth) return false;
  for (let i = messages.length - 2; i >= 0; i--) if (messages[i].role === "user") return !!messages[i].plan;
  return false;
}

export function useClaudeStatus(): ClaudeStatus | null {
  const running = useBrain((s) => s.running);
  const phase = useBrain((s) => s.phase);
  const authError = useBrain((s) => s.authError);
  // primitives only: the toolbar must not re-render on every streamed token
  const curTool = useBrain((s) => s.runningTools[s.runningTools.length - 1]?.name || "");
  const steps = useBrain((s) => doneSteps(lastAssistant(s.messages)));
  const waitingPlan = useBrain((s) => !s.running && planWaiting(s.messages));
  const clients = useStore((s) => s.clients);
  // the snake's own count, so an outside Claude's run ends with «Готово · N правок» as well
  // (an in-app turn that just ended has its own «Готово» from the Brain: the snake's would repeat it)
  const ps = usePresenceState();
  const inAppEnded = useBrain((s) => lastAssistant(s.messages)?.endedAt || 0);
  const extDone = !!ps && ps.mode !== "off" && ps.done && ps.edits > 0 && Date.now() - inAppEnded > 15_000 ? ps.edits : 0;
  const [after, setAfter] = useState<ClaudeStatus | null>(null);
  const [, tick] = useState(0);
  const wasRunning = useRef(running);

  // A run just ended: «Готово · N правок» for 4 s, or «Не получилось — открыть» until the next run.
  useEffect(() => {
    if (running) {
      setAfter(null);
    } else if (wasRunning.current) {
      const last = lastAssistant(getBrain().messages);
      if (last?.error && !last.stopped && !last.auth) setAfter({ kind: "failed" });
      else if (last?.done && !last.stopped && !last.auth) setAfter({ kind: "done", n: editCount(last) });
    }
    wasRunning.current = running;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  useEffect(() => {
    if (!after) return;
    const t = window.setTimeout(() => setAfter(null), after.kind === "done" ? 4000 : 60_000);
    return () => window.clearTimeout(t);
  }, [after]);

  // Claude Desktop / Claude Code working through the bridge: calls are short, so the pill holds 2.5 s.
  const now = Date.now();
  const ext = clients.filter((c) => c.name !== "Gargona Brain" && c.calls > 0 && !PASSIVE_METHOD.test(c.lastMethod || "") && ((c.busy || 0) > 0 || now - (c.lastSeen || 0) < 2500));
  useEffect(() => {
    if (!ext.length) return;
    const t = window.setTimeout(() => tick((n) => n + 1), 2600);
    return () => window.clearTimeout(t);
  });

  if (authError) return { kind: "signin" };
  if (running) {
    if (phase === "waiting" || phase === "approval") return { kind: "waiting" };
    if (curTool) {
      const n = strip(curTool);
      if (LOOK.test(n)) return { kind: "looking" };
      if (STUDY.test(n)) return { kind: "studying" };
      return { kind: "editing", n: steps + 1 };
    }
    return { kind: "thinking" };
  }
  if (waitingPlan) return { kind: "waiting" };
  if (ext.length) {
    const c = ext[0];
    if (c.lastMethod && LOOK_METHOD.test(c.lastMethod)) return { kind: "looking" };
    return /claude/i.test(c.name) ? { kind: "editing" } : { kind: "external", name: c.name };
  }
  if (after) return after;
  return extDone ? { kind: "done", n: extDone } : null;
}

/** Heads that count for the crown: creative heads that are connected or need a sign-in. */
function crownHeads(heads: HeadInfo[]): HeadInfo[] {
  return heads.filter((h) => h.source !== "suggested" && h.status !== "missing" && h.status !== "failed" && (h as HeadInfo & { creative?: boolean }).creative !== false);
}

const BUILTIN: Record<string, RegExp> = {
  edit: /^(timeline_|export_|markers_|captions_|montage_|history_|selection_|playback_|storyboard_|project_)/,
  motion: /^motion_/,
  ears: /^(media_transcribe|media_beats|media_detect_silence|media_detect_scenes|timeline_transcript)$/,
  eyes: /^(timeline_look|motion_look|notes_look|media_frames|editor_screenshot|channel_style|youtube_|telegram_|web_research)/,
};

function headWorking(h: HeadInfo, running: { name: string }[]): boolean {
  for (const t of running) {
    if (h.source === "built-in") {
      const re = BUILTIN[h.id];
      if (re && t.name.startsWith("mcp__gargona__") && re.test(strip(t.name))) return true;
    } else if (h.tools && t.name.startsWith(h.tools)) return true;
  }
  return false;
}

export interface Crown {
  ticks: CrownState[];
  connected: number;
  working: number;
  /** the crown's heads by name, in tick order (the heads popover on the nest) */
  heads: { id: string; label: string; state: CrownState }[];
}

export function useCrown(): Crown {
  const heads = useStore((s) => s.heads);
  const runningTools = useBrain((s) => s.runningTools);
  // heads the snake's forks run on (an outside Claude generating with a head counts too)
  const forking = usePresenceState()?.workingHeads;
  const list = crownHeads(heads);
  const ticks: CrownState[] = list.map((h) => (headWorking(h, runningTools) || !!forking?.includes(h.id) ? "working" : h.status === "needs-auth" ? "signin" : "idle"));
  return {
    ticks,
    connected: list.filter((h) => h.status !== "needs-auth").length,
    working: ticks.filter((t) => t === "working").length,
    heads: list.map((h, i) => ({ id: h.id, label: h.label, state: ticks[i] })),
  };
}
