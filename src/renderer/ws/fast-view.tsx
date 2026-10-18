// The «Быстрый» screen (E10.1 UI, ВЗ.5; note 27 §2.3, note 02 §2, note 15 §13): the viewer with the
// draft on screen, the drafts (2 in v0) and the stack of plan steps — no timeline. «Открыть в Про» is
// always at the top right. Without motion: the drafts stand in their places from the first frame and
// a new one appears by one change of opacity (0.16 s, М15); steps change by events, nothing loops.
// The engine keeps the run (fast.* commands, stream 3); the brain builds the drafts (stream 1).
import { useEffect, useState, type FormEvent } from "react";
import type { FastDraft, FastRun, FastStep, Project } from "../../shared/types";
import { codeInfo } from "../../craft/core/codes";
import { Button, Icon, IconButton, Mark, type IconName } from "../../renderer-next";
import Preview from "../components/Preview";
import { goHome } from "../shell/nav";
import { rpc, setState, useStore } from "../store";
import { useBrain, type BrainMessage } from "../brain";
import { ApprovalCards } from "./brain-approval";
import { fastBrain, fastInputs, openFastInPro, sendFast, startFast, stopFast } from "./fast-run";
import { fm } from "./fast.messages";
import { track } from "./telemetry";
import "./fast.css";

/** Runs whose first draft was already reported (task 1 of note 27 §2.1: idea → first draft). */
const reported = new Set<number>();

const AXES = ["hook", "order", "music", "pace", "look", "captions", "voice", "length"] as const;
const STEP_ICON: Record<FastStep["status"], IconName> = { planned: "dot", running: "hourglass", waiting: "clock", done: "check", failed: "warning", skipped: "minus" };

function stepLabel(s: FastStep, i: number, t: ReturnType<typeof fm.useT>): string {
  if (s.title) return s.title;
  const key = `fast.type.${s.type}`;
  if (s.type === "fast.draft") return t("fast.type.fast.draft", { label: s.draft || "?" });
  const known = ["input.files", "ears.transcribe", "edit.cutSilence", "claude.select", "claude.script", "claude.hook", "cloud.generate", "check.drafts", "user.choose", "output.export"];
  return known.includes(s.type) ? t(key as "fast.type.input.files") : t("fast.type.other", { n: i + 1 });
}

// The run's own words (a stop reason, a step's error) are engine or tool text: the screen says what
// happened in the creator's language and keeps the text in a data attribute (27 §6.3: no service names
// or ids on screen). What Claude says to the creator is in the Claude line above the drafts.
export function statusLine(r: FastRun, t: (k: any, p?: any) => string): string {
  if (r.status === "chosen") return t("fast.status.chosen", { label: r.drafts.find((d) => d.id === r.chosen)?.label || "?" });
  // who stopped it (FastRun.stoppedBy, 13 №260): a run without the field was stopped by the creator
  if (r.status === "stopped") {
    const by = stoppedBy(r);
    if (by === "claude") return t("fast.status.stopped.claude");
    if (by === "user") return t("fast.status.stopped.user");
  }
  return t(`fast.status.${r.status}`);
}

/** Who stopped a stopped run: "user" (the creator's «Стоп», also an old file without the field), "claude", "system". */
export function stoppedBy(r: Pick<FastRun, "status" | "stoppedBy">): "user" | "claude" | "system" | null {
  if (r.status !== "stopped") return null;
  return r.stoppedBy === "claude" || r.stoppedBy === "system" ? r.stoppedBy : "user";
}

/** A judge code ("D1.black-frames") as the creator reads it: «Д1 Чёрные кадры вне намерения». */
export function judgeCodeLabel(code: string): string {
  const info = codeInfo(code);
  return info ? `${info.ru} ${info.title}` : "";
}

function DraftCard({ d, run }: { d: FastDraft; run: FastRun }) {
  const t = fm.useT();
  const onScreen = d.id === run.active;
  const chosen = d.id === run.chosen;
  const ready = d.status === "ready";
  // only the decisions the screen can name (unknown keys are Claude's or the engine's service names)
  const axes = AXES.filter((a) => d.decisions[a]);
  const codes = (d.review?.codes || []).map(judgeCodeLabel);
  const named = [...new Set(codes.filter(Boolean))];
  return (
    <li className="fv-draft" data-fast-draft={d.label} data-state={d.status} data-on-screen={onScreen || undefined} data-chosen={chosen || undefined}>
      <div className="fv-draft-head">
        <b className="fv-draft-label">{t("fast.draft", { label: d.label })}</b>
        <span className="fv-draft-state">{chosen ? t("fast.chosen") : onScreen ? t("fast.onScreen") : t(`fast.draft.${d.status}` as "fast.draft.ready")}</span>
        {ready && d.duration ? <span className="fv-draft-len">{t("fast.draft.len", { s: Math.round(d.duration) })}</span> : null}
      </div>
      {axes.length > 0 && (
        <dl className="fv-decisions">
          {axes.map((a) => (
            <div key={a}>
              <dt>{t(`fast.axis.${a}` as "fast.axis.hook")}</dt>
              <dd>{d.decisions[a]}</dd>
            </div>
          ))}
        </dl>
      )}
      {d.why && <p className="fv-why">{d.why}</p>}
      {d.review && (
        <p className="fv-judge" data-ok={d.review.ok || undefined} data-codes={(d.review.codes || []).join(" ") || undefined}>
          {d.review.ok ? t("fast.draft.judge.ok") : named.length ? t("fast.draft.judge.bad", { codes: named.join(", ") }) : t("fast.draft.judge.some")}
        </p>
      )}
      <div className="fv-draft-actions">
        <Button size="s" icon="play" disabled={onScreen} onClick={() => void rpc("fast.draft.show", { label: d.label })}>
          {t("fast.show")}
        </Button>
        <Button size="s" variant={chosen ? "secondary" : "primary"} icon="check" disabled={!ready || chosen} onClick={() => void rpc("fast.choose", { label: d.label })}>
          {chosen ? t("fast.chosen") : t("fast.choose")}
        </Button>
      </div>
    </li>
  );
}

function StepStack({ run }: { run: FastRun }) {
  const t = fm.useT();
  return (
    <ol className="fv-steps" aria-label={t("fast.steps")}>
      {run.steps.map((s, i) => (
        <li key={s.id} className="fv-step" data-state={s.status} data-fast-step={s.type}>
          <Icon name={STEP_ICON[s.status]} size={14} />
          <span className="fv-step-text">{stepLabel(s, i, t)}</span>
          {s.estimate?.credits ? <span className="fv-step-cost">{t("fast.cost", { credits: s.estimate.credits })}</span> : null}
          <span className="fv-step-state" data-error={(s.status === "failed" && s.error) || undefined}>{s.status !== "failed" && s.note ? s.note : t(`fast.step.${s.status}` as "fast.step.done")}</span>
        </li>
      ))}
    </ol>
  );
}

function StartForm({ project }: { project: Project }) {
  const t = fm.useT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const files = fastInputs(project).length;
  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await startFast({ prompt: text });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="fv-start" onSubmit={(e) => void go(e)} data-fast-start="">
      <h2 className="fv-h">{t("fast.start.title")}</h2>
      <textarea className="g-input fv-start-input" rows={4} value={text} placeholder={t("fast.start.ph")} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void go();
      }} />
      <p className="fv-note">{files ? t("fast.start.files", { n: files }) : t("fast.start.noFiles")}</p>
      {fastBrain() === "cloud" && <p className="fv-note">{t("fast.start.cloud")}</p>}
      <Button type="submit" variant="primary" icon="wand" loading={busy} disabled={busy || (!text.trim() && !files)}>
        {t("fast.start.go")}
      </Button>
    </form>
  );
}

function ChangeBox() {
  const t = fm.useT();
  const [text, setText] = useState("");
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const v = text.trim();
    if (!v) return;
    if (await sendFast(v)) setText("");
  };
  return (
    <form className="fv-change" onSubmit={(e) => void send(e)}>
      <label className="fv-h3" htmlFor="fv-change-input">
        {t("fast.change")}
      </label>
      <div className="fv-change-row">
        <input id="fv-change-input" className="g-input" value={text} placeholder={t("fast.change.ph")} onChange={(e) => setText(e.target.value)} />
        <IconButton icon="send" label={t("fast.send")} type="submit" disabled={!text.trim()} />
      </div>
    </form>
  );
}

/**
 * What Claude last said that the creator must act on: an error of its turn, or a question it ended on.
 * The Fast view has no chat, so without this line a question or a failed turn would be invisible.
 */
export function lastClaudeWord(messages: BrainMessage[]): { kind: "error" | "question"; text: string } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "user") return null;
    if (m.error && !m.stopped) return { kind: "error", text: m.error };
    const last = [...m.items].reverse().find((x) => x.type === "text");
    const text = last && last.type === "text" ? last.text.trim() : "";
    if (!text) continue;
    if (m.done && /[?？]\s*$/.test(text)) {
      // the last question of the message (its last line or sentence), as Claude wrote it
      const line = text.split(/\n+/).filter((l) => l.trim()).pop() || text;
      const q = line.length > 240 ? line.slice(line.length - 240).replace(/^\S*\s/, "…") : line;
      return { kind: "question", text: q.trim() };
    }
    return null;
  }
  return null;
}

function ClaudeLine() {
  const t = fm.useT();
  const messages = useBrain((b) => b.messages);
  const w = lastClaudeWord(messages);
  if (!w) return null;
  return (
    <p className="fv-claude" data-fast-claude={w.kind} role={w.kind === "error" ? "alert" : "status"}>
      <Icon name={w.kind === "error" ? "warning" : "chat"} size={14} />
      <span>
        <b>{w.kind === "error" ? t("fast.claude.error") : t("fast.claude.asks")}</b> {w.text}
      </span>
    </p>
  );
}

/** The whole workspace of a Fast project (App renders it instead of the islands when project.mode is "fast"). */
export default function FastView() {
  const t = fm.useT();
  const project = useStore((s) => s.project);
  const brainRunning = useBrain((b) => b.running);
  const firstDraft = project?.fast?.firstDraftAt;
  const runStart = project?.fast?.startedAt;
  // E19.8 task.done «1»: the time from the creator's request to the first draft (only with consent)
  useEffect(() => {
    if (!firstDraft || !runStart || reported.has(runStart)) return;
    reported.add(runStart);
    track("task.done", { task: "1", ms: Math.max(0, firstDraft - runStart) });
  }, [firstDraft, runStart]);
  if (!project) return null;
  const run = project.fast;
  const stopped = run?.status === "stopped" || run?.status === "failed";
  return (
    <div className="app fv" data-fast-view="">
      <header className="fv-bar">
        {/* the snake's nest, as in the workspace toolbar: Claude's presence starts and rests here */}
        <Mark size={18} tone={brainRunning ? "agent" : "muted"} coilable data-presence-nest="" className="fv-nest" />
        <IconButton icon="arrowLeft" label={t("fast.home")} onClick={() => void goHome()} />
        <span className="fv-mode">{t("fast.mode")}</span>
        <span className="fv-name">{project.name}</span>
        {run && (
          <span className="fv-status" data-fast-status={run.status} data-stopped-by={stoppedBy(run) || undefined} aria-live="polite">
            {statusLine(run, t)}
          </span>
        )}
        <span className="fv-spacer" />
        {run && !stopped && (run.status === "planning" || run.status === "running" || brainRunning) && (
          <Button size="s" icon="stop" data-fast-stop="" onClick={() => void stopFast()}>
            {t("fast.stop")}
          </Button>
        )}
        {run && stopped && (
          <Button size="s" icon="play" onClick={() => void rpc("fast.resume", {}).then(() => sendFast(run.prompt || ""))}>
            {t("fast.resume")}
          </Button>
        )}
        <Button size="s" icon="export" kbd="Ctrl+E" onClick={() => setState({ showExport: true })}>
          {t("fast.export")}
        </Button>
        <Button size="s" variant="primary" icon="layoutEdit" title={t("fast.openPro.hint")} data-open-pro="" onClick={() => void openFastInPro()}>
          {t("fast.openPro")}
        </Button>
      </header>
      <section className="g-island ws-island ws-viewer fv-viewer" data-island="viewer" data-region="viewer" aria-label={project.name}>
        <Preview />
      </section>
      <aside className="g-island fv-side" data-island="fast" aria-label={t("fast.mode")}>
        {/* a call that needs the creator's yes (spending, the network, files outside the project) waits
            here: the Fast view has no Claude island, and an unseen card would stall the run */}
        <ApprovalCards />
        <ClaudeLine />
        {!run ? (
          <StartForm project={project} />
        ) : (
          <>
            {run.prompt && (
              <section className="fv-asked">
                <h3 className="fv-h3">{t("fast.asked")}</h3>
                <p>{run.prompt}</p>
              </section>
            )}
            <section>
              <h3 className="fv-h3">{t("fast.drafts")}</h3>
              {run.drafts.length ? (
                <ul className="fv-drafts">
                  {run.drafts.map((d) => (
                    <DraftCard key={d.id} d={d} run={run} />
                  ))}
                </ul>
              ) : (
                <p className="fv-note">{t("fast.noDrafts")}</p>
              )}
            </section>
            <section>
              <h3 className="fv-h3">{t("fast.steps")}</h3>
              <StepStack run={run} />
            </section>
            <ChangeBox />
          </>
        )}
      </aside>
    </div>
  );
}

/** The run's drafts a test or the palette can name. */
export function fastLabels(p: Project | null): string[] {
  return p?.fast?.drafts.map((d) => d.label) ?? [];
}

