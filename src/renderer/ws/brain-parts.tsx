// Parts of the Brain thread (DESIGN §4.11, §5.6): Claude's turn, the creator's bubble, step cards
// with human labels, the checkpoint row, the «Что я посмотрел» filmstrip, the verification footer,
// answer chips, the plan ledger, error / sign-in cards and turns made from Claude Desktop actions.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Chip, Dialog, Icon, IconButton, Pill, fmt, toast, useLang, type IconName } from "../../renderer-next";
import type { ActivityEntry, Project } from "../../shared/types";
import { brainLogin, brainReset, brainRetry, brainSend, useBrain, type BrainMessage, type ToolItem } from "../brain";
import Markdown from "../components/Markdown";
import { humanActivity } from "../components/ActivityPopover";
import { affectedRange, hideInk, showInk } from "../components/InkLayer";
import { getState, select, seek, setPrefs, useStore } from "../store";
import { bm, sm } from "./brain.messages";
import { isServiceClient } from "./client-names";
import { parseReply, type VerifyKind } from "./brain-reply";
import { presencePoint } from "./presence-state";
import { UNDOABLE_METHODS, areaOf, clock, gazeFrames, humanError, iconOf, isService, mutates, rawError, repeatKey, seconds, stepLabel, stepTarget, tr, type Area } from "./brain-steps";

// ─────────────────────────────────────────────────────────── helpers

export function useTick(on: boolean, ms = 500) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => tick((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [on, ms]);
}

/** «14:32» in the UI language (24-hour in RU and UZ). */
export function hhmm(at: number, lang = "ru"): string {
  return new Date(at).toLocaleTimeString(lang === "en" ? "en-GB" : "ru-RU", { hour: "2-digit", minute: "2-digit" });
}

const copyText = (text: string, ok: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast({ text: ok, tone: "ok" }),
    () => toast({ text: bm.t("step.copyFail"), tone: "error" }),
  );

const AREA_ICON: Record<Area, IconName> = { edit: "scissors", look: "gaze", listen: "headEars", motion: "headMotion", media: "filePlus", board: "storyboard", heads: "heads", project: "folder", research: "research", files: "file", service: "list" };

// ─────────────────────────────────────────────────────────── step rows

function StatusMark({ status }: { status: ToolItem["status"] }) {
  if (status === "running") return <span className="gb-arc" role="img" aria-label={bm.t("step.running")} />;
  if (status === "done") return <Icon name="check" size={14} className="gb-st gb-st-done" label={bm.t("step.done")} />;
  if (status === "stopped") return <Icon name="pause" size={14} className="gb-st gb-st-stopped" label={bm.t("step.stopped")} />;
  return <Icon name="close" size={14} className="gb-st gb-st-fail" label={status === "denied" ? bm.t("step.denied") : bm.t("step.failed")} />;
}

function elapsedOf(t: ToolItem): string {
  if (t.status === "running") return t.startedAt ? seconds((Date.now() - t.startedAt) / 1000) : "";
  return t.startedAt && t.endedAt && t.endedAt >= t.startedAt ? seconds((t.endedAt - t.startedAt) / 1000) : "";
}

/** One row: glyph, human label (×N for repeats), frame thumbnail, time, status; failures explain why. */
const StepRow = memo(function StepRow({ group, live }: { group: ToolItem[]; live: boolean }) {
  const t = group[group.length - 1];
  const failed = t.status === "error" || t.status === "denied";
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState(false);
  const [raw, setRaw] = useState(false);
  const project = useStore((s) => s.project);
  useLang();
  useTick(t.status === "running");
  const many = group.length > 1;
  // Running steps speak in the present; a failed, refused or stopped one is negated past
  // («Не добавил … ✕ Почему?»): it never reads as done.
  const label = stepLabel(t, t.status === "running" ? "ing" : failed || t.status === "stopped" ? "fail" : many ? "many" : "done", project);
  const target = stepTarget(t, project);
  const thumb = t.images?.[t.images.length - 1];
  // Hover or focus shows the range the step touched as ink on the timeline ruler.
  const inked = useRef(false);
  const inkOn = () => {
    const r = affectedRange(t.input);
    if (!r) return;
    showInk(r.start, r.end, true);
    inked.current = true;
  };
  const inkOff = () => {
    if (!inked.current) return;
    inked.current = false;
    hideInk();
  };
  useEffect(() => () => inkOff(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const onMain = () => {
    if (target?.clipId) select([target.clipId]);
    if (target?.time !== undefined) seek(target.time);
    // the snake points at what the step touched (§6: a Brain step row was clicked)
    const media = typeof t.input?.mediaId === "string" ? t.input.mediaId : undefined;
    if (target?.clipId) presencePoint({ clipId: target.clipId }, label);
    else if (media) presencePoint({ mediaId: media }, label);
    else if (target?.time !== undefined || areaOf(t) === "look") presencePoint({ region: "viewer" }, label);
    setOpen((o) => !o);
  };
  const reason = failed ? humanError(t, project) : "";
  const rawReason = failed ? rawError(t, project) : "";
  return (
    <li className="gb-step" data-status={t.status} data-tool-id={t.id} data-area={areaOf(t)} data-live={live || undefined}>
      <div className="gb-step-row">
        <button type="button" className="gb-step-main" aria-expanded={open} onClick={onMain} onMouseEnter={inkOn} onMouseLeave={inkOff} onFocus={inkOn} onBlur={inkOff} title={label}>
          <Icon name={iconOf(t)} size={14} className="gb-step-glyph" />
          <span className="gb-step-label">
            {label}
            {many && <span className="gb-step-times">×{group.length}</span>}
          </span>
          {thumb && <img className="gb-step-thumb" src={window.gargona.mediaUrl(thumb)} alt="" draggable={false} />}
          <span className="gb-step-time">{elapsedOf(t)}</span>
          <StatusMark status={t.status} />
        </button>
        {failed && (
          <button type="button" className="gb-why" aria-expanded={why} onClick={() => setWhy((w) => !w)}>
            {why ? bm.t("step.whyHide") : bm.t("step.why")}
          </button>
        )}
      </div>
      {failed && why && (
        <div className="gb-step-why" role="note">
          <p>{reason}</p>
          {raw && rawReason !== reason && <p className="gb-step-raw-why">{rawReason}</p>}
          <div className="gb-step-why-actions">
            {t.status === "error" && (
              <Button size="s" variant="ghost" icon="refresh" onClick={() => void brainSend(bm.t("step.retryPrompt", { label, reason: reason.replace(/\.$/, "") }))}>
                {bm.t("retry")}
              </Button>
            )}
            {rawReason && rawReason !== reason && (
              <Button size="s" variant="ghost" icon={raw ? "chevronUp" : "chevronDown"} aria-expanded={raw} onClick={() => setRaw(!raw)}>
                {bm.t("step.rawError")}
              </Button>
            )}
          </div>
        </div>
      )}
      {open && <StepDetail t={t} />}
    </li>
  );
});

function StepDetail({ t }: { t: ToolItem }) {
  const [raw, setRaw] = useState(false);
  const [full, setFull] = useState(false);
  const project = useStore((s) => s.project);
  const target = stepTarget(t, project);
  const result = t.result || "";
  const long = result.length > 700;
  const args = summarize(t.input);
  return (
    <div className="gb-step-detail">
      {t.note && <p className="gb-step-note">{t.note}</p>}
      {!!t.images?.length && (
        <div className="gb-step-frames">
          {t.images.map((p) => (
            <button key={p} type="button" className="gb-step-frame" title={bm.t("step.showFile")} onClick={() => window.gargona.showItem(p)}>
              <img src={window.gargona.mediaUrl(p)} alt={bm.t("step.frame")} draggable={false} />
            </button>
          ))}
        </div>
      )}
      <div className="gb-step-actions">
        {target?.time !== undefined && (
          <Button size="s" variant="ghost" icon="play" onClick={() => seek(target.time!)}>
            {bm.t("step.goto", { time: clock(target.time) })}
          </Button>
        )}
        {target?.clipId && (
          <Button size="s" variant="ghost" icon="cursor" onClick={() => select([target.clipId!])}>
            {bm.t("step.select")}
          </Button>
        )}
        {(args || result) && (
          <Button size="s" variant="ghost" icon={raw ? "chevronUp" : "chevronDown"} aria-expanded={raw} onClick={() => setRaw(!raw)}>
            {bm.t("step.details")}
          </Button>
        )}
        <Button size="s" variant="ghost" icon="copy" onClick={() => void copyText(`${t.name}\n${JSON.stringify(t.input, null, 2)}${result ? `\n\n${result}` : ""}`, bm.t("step.copied"))}>
          {bm.t("step.copy")}
        </Button>
      </div>
      {raw && (
        <div className="gb-step-raw">
          {args && <pre>{args}</pre>}
          {result && <pre>{full || !long ? result : `${result.slice(0, 700)}…`}</pre>}
          {long && (
            <Button size="s" variant="link" onClick={() => setFull(!full)}>
              {full ? bm.t("step.less") : bm.t("step.full")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Short "key: value" lines for a tool's input (Details only). */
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

/** Consecutive repeats of the same step on the same target collapse into one row (×N). */
function collapse(tools: ToolItem[]): ToolItem[][] {
  const out: ToolItem[][] = [];
  for (const t of tools) {
    const last = out[out.length - 1];
    if (last && repeatKey(last[last.length - 1]) === repeatKey(t) && t.status !== "running") last.push(t);
    else out.push([t]);
  }
  return out;
}

/** Areas that work on the project itself: a card mixing them is «Проект», not whichever came first. */
const PROJECT_WORK = new Set<Area>(["edit", "board", "media", "motion", "project"]);

/**
 * The area that names a card: the one that holds most of its visible steps. A mixed batch of project
 * work (created the project, imported, placed clips, a storyboard, notes) without a majority is «Проект».
 */
function dominantArea(tools: ToolItem[]): Area {
  const counts = new Map<Area, number>();
  for (const t of tools) counts.set(areaOf(t), (counts.get(areaOf(t)) || 0) + 1);
  let best: Area = "service";
  let n = 0;
  for (const [a, c] of counts) if (c > n || (c === n && best === "service")) [best, n] = [a, c];
  if (counts.size > 1 && n * 2 <= tools.length) {
    const work = [...counts].filter(([a]) => PROJECT_WORK.has(a)).reduce((s, [, c]) => s + c, 0);
    if (work * 2 > tools.length) return "project";
  }
  return best;
}

function spanOf(tools: ToolItem[]): number {
  const starts = tools.map((t) => t.startedAt || 0).filter(Boolean);
  const ends = tools.map((t) => t.endedAt || (t.status === "running" ? Date.now() : 0)).filter(Boolean);
  if (!starts.length || !ends.length) return 0;
  return Math.max(0, Math.max(...ends) - Math.min(...starts)) / 1000;
}

/** «Монтаж · 9 действий · 4,2 с ▾»: consecutive tool calls; service calls behind a toggle. */
export function StepCard({ tools, live, header }: { tools: ToolItem[]; live: boolean; header?: ReactNode }) {
  useLang();
  const visible = tools.filter((t) => !isService(t) || t.status === "error" || t.status === "denied");
  const service = tools.length - visible.length;
  const running = tools.some((t) => t.status === "running");
  useTick(running, 1000);
  const [showService, setShowService] = useState(false);
  const shown = showService ? tools : visible;
  const rows = useMemo(() => collapse(shown), [shown]);
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (live || running || rows.length <= 8);
  const area = visible.length ? dominantArea(visible) : "service";
  const span = spanOf(tools);
  const failed = tools.some((t) => t.status === "error" || t.status === "denied");
  if (!visible.length && !showService) {
    // Only housekeeping: one quiet line.
    return (
      <div className="gb-steps gb-steps-quiet" data-area="service">
        <button type="button" className="gb-steps-quietbtn" onClick={() => setShowService(true)} aria-expanded={false}>
          {running ? <span className="gb-arc" aria-hidden="true" /> : <Icon name="list" size={14} />}
          <span>{bm.t("area.service")}</span>
          <span className="gb-dot">·</span>
          <span>{bm.t("steps.count", { n: tools.length })}</span>
          <Icon name="chevronRight" size={14} className="gb-steps-chev" />
        </button>
      </div>
    );
  }
  return (
    <div className="gb-steps" data-area={area} data-running={running || undefined} data-failed={failed || undefined}>
      <button type="button" className="gb-steps-head" aria-expanded={expanded} onClick={() => setOpen(!expanded)} title={expanded ? bm.t("steps.collapse") : bm.t("steps.expand")}>
        <Icon name={AREA_ICON[area]} size={14} className="gb-steps-icon" />
        <span className="gb-steps-title">{header ?? bm.t(`area.${area}` as "area.edit")}</span>
        <span className="gb-steps-meta">
          {bm.t("steps.count", { n: visible.length || tools.length })}
          {span >= 0.1 && ` · ${seconds(span)}`}
        </span>
        <Icon name="chevronDown" size={14} className="gb-steps-chev" />
      </button>
      {expanded && (
        <ul className="gb-steps-list">
          {rows.map((g) => (
            <StepRow key={g[0].id} group={g} live={live} />
          ))}
        </ul>
      )}
      {expanded && service > 0 && (
        <button type="button" className="gb-steps-service" aria-pressed={showService} onClick={() => setShowService(!showService)}>
          {showService ? bm.t("steps.hideService") : bm.t("steps.service", { n: service })}
        </button>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── checkpoint (§4.11)

/** When this renderer started: activity before it came from the engine's own log (getState). */
const RENDERER_START = Date.now() - performance.now();

/**
 * How many engine undo steps lead back to `at`, and whether the log covers that far. The engine marks
 * every entry that put a step on the undo stack (ActivityEntry.undoable); a log without that mark
 * (an older engine) falls back to the list of undoable methods.
 */
export function revertPlan(at: number, activity: readonly ActivityEntry[]): { count: number; yours: number; available: boolean } {
  let count = 0;
  let yours = 0;
  const marked = activity.some((e) => e.undoable !== undefined);
  for (const e of activity) {
    if (e.at < at || !e.ok) continue;
    if (e.method === "history.undo") count--;
    else if (e.method === "history.redo") count++;
    else if (marked ? e.undoable === true : UNDOABLE_METHODS.has(e.method)) {
      count++;
      if (e.source !== "claude") yours++;
    }
  }
  const trimmed = activity.length >= 300 && activity[0].at > at;
  const covered = at >= RENDERER_START || (activity.length > 0 && activity[0].at <= at);
  count = Math.max(0, count);
  return { count, yours: Math.min(yours, count), available: covered && !trimmed };
}

export function CheckpointRow({ at, n }: { at: number; n: number }) {
  const lang = useLang();
  const activity = useStore((s) => s.activity);
  const running = useBrain((s) => s.running);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = revertPlan(at, activity);
  const time = hhmm(at, lang);
  const revert = async () => {
    setBusy(true);
    let done = 0;
    for (let k = 0; k < plan.count; k++) {
      const r = await window.gargona.rpc("history.undo", {});
      if (r.error || r.result?.ok === false) break;
      done++;
    }
    setBusy(false);
    setAsk(false);
    if (!done) {
      toast({ text: bm.t("cp.nothing") });
      return;
    }
    toast({
      text: done < plan.count ? bm.t("cp.partial") : bm.t("cp.done", { time }),
      tone: "agent",
      icon: "checkpoint",
      duration: 8000,
      action: {
        label: bm.t("cp.redo"),
        onClick: async () => {
          for (let k = 0; k < done; k++) {
            const r = await window.gargona.rpc("history.redo", {});
            if (r.error || r.result?.ok === false) break;
          }
        },
      },
    });
  };
  return (
    <div className="gb-cp" role="group" aria-label={bm.t("cp.row", { time, n })}>
      <Icon name="checkpoint" size={14} className="gb-cp-icon" />
      <span className="gb-cp-text">{bm.t("cp.row", { time, n })}</span>
      <Button
        size="s"
        variant="ghost"
        className="gb-cp-btn"
        disabled={!plan.available || running || busy || plan.count === 0}
        title={!plan.available ? bm.t("cp.unavailable") : undefined}
        onClick={() => setAsk(true)}
      >
        {bm.t("cp.revert")}
      </Button>
      <Dialog
        open={ask}
        onClose={() => !busy && setAsk(false)}
        title={bm.t("cp.title", { time })}
        closeLabel={bm.t("close")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAsk(false)} disabled={busy}>
              {bm.t("cp.cancel")}
            </Button>
            <Button variant="danger" icon="checkpoint" loading={busy} onClick={() => void revert()}>
              {bm.t("cp.revert")}
            </Button>
          </>
        }
      >
        <p className="gb-dialog-p">{bm.t("cp.body", { n: plan.count })}</p>
        {plan.yours > 0 && <p className="gb-dialog-p">{bm.t("cp.bodyYours", { n: plan.yours })}</p>}
        <p className="gb-dialog-p gb-dim">{bm.t("cp.bodyRedo")}</p>
      </Dialog>
    </div>
  );
}

// ─────────────────────────────────────────────────────────── gaze filmstrip

export function GazeStrip({ tools }: { tools: ToolItem[] }) {
  const project = useStore((s) => s.project);
  useLang();
  const frames = useMemo(() => gazeFrames(tools, project), [tools, project]);
  if (!frames.length) return null;
  return (
    <div className="gb-gaze" data-region="gaze">
      <span className="gb-gaze-title">{bm.t("gaze.title")}</span>
      <ul className="gb-gaze-row">
        {frames.map((f, k) => (
          <li key={f.id} style={{ animationDelay: `${Math.min(k, 8) * 40}ms` }}>
            <button
              type="button"
              className="gb-gaze-frame"
              data-gaze-frame={f.id}
              aria-label={f.time !== undefined ? bm.t("gaze.frame", { time: clock(f.time) }) : bm.t("gaze.frameNoTime")}
              onClick={() => (f.time !== undefined ? seek(f.time) : window.gargona.showItem(f.path))}
            >
              <img src={window.gargona.mediaUrl(f.path)} alt="" draggable={false} />
            </button>
            {f.time !== undefined && <span className="gb-gaze-tc" aria-hidden="true">{clock(f.time)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─────────────────────────────────────────────────────────── media-first replies (§4.11)

const MAKES_MEDIA = /^(media_import_url|media_import|motion_create|motion_from_template|montage_beat_sync)$/;

/** What this turn brought into the project (generated or imported media), as tiles. */
export function GeneratedGrid({ tools }: { tools: ToolItem[] }) {
  useLang();
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const items = useMemo(() => {
    if (!project) return [];
    const seen = new Set<string>();
    const out: Project["media"] = [];
    for (const t of tools) {
      if (t.status !== "done" || !t.result) continue;
      const n = shortName(t.name);
      if (!MAKES_MEDIA.test(n) || n === "montage_beat_sync") continue;
      for (const m of project.media) if (!seen.has(m.id) && t.result.includes(m.id)) {
        seen.add(m.id);
        out.push(m);
      }
    }
    return out.slice(0, 8);
  }, [tools, project]);
  if (!items.length) return null;
  const place = async (mediaId: string) => {
    const r = await window.gargona.rpc("timeline.addClip", { mediaId });
    toast(r.error ? { text: r.error, tone: "error" } : { text: bm.t("gen.placed"), tone: "ok" });
  };
  return (
    <div className="gb-gen">
      <span className="gb-gaze-title">{bm.t("gen.title")}</span>
      <ul className="gb-gen-grid">
        {items.map((m) => {
          const thumb = m.kind === "image" ? m.path : analysis[m.id]?.thumbnail;
          const glyph: IconName = m.kind === "motion" ? "headMotion" : m.kind === "image" ? "image" : m.hasVideo ? "film" : "music";
          return (
            <li key={m.id} className="gb-gen-tile" data-gen-media-id={m.id}>
              <span className="gb-gen-art">
                {thumb ? <img src={window.gargona.mediaUrl(thumb)} alt="" draggable={false} /> : <Icon name={glyph} size={20} />}
                <span className="gb-gen-actions">
                  <Button size="s" variant="secondary" icon="plus" onClick={() => void place(m.id)}>
                    {bm.t("gen.place")}
                  </Button>
                </span>
              </span>
              <span className="gb-gen-name" title={m.name}>
                <Icon name={glyph} size={12} />
                <span>{m.name}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ─────────────────────────────────────────────────────────── verification, question, plan

const VERIFY_ICON: Record<VerifyKind, IconName> = { ok: "checkCircle", assume: "info", fail: "error" };
const VERIFY_KEY: Record<VerifyKind, "verify.ok" | "verify.assume" | "verify.fail"> = { ok: "verify.ok", assume: "verify.assume", fail: "verify.fail" };

export function VerifyLines({ lines }: { lines: { kind: VerifyKind; text: string }[] }) {
  if (!lines.length) return null;
  return (
    <ul className="gb-verify">
      {lines.map((l, k) => (
        <li key={k} data-kind={l.kind}>
          <Icon name={VERIFY_ICON[l.kind]} size={14} />
          <span>
            <b>{bm.t(VERIFY_KEY[l.kind])}:</b> {l.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function QuestionChips({ prompt, options, onAnswer, onOwn }: { prompt?: string; options: { text: string; suggested: boolean }[]; onAnswer: (text: string) => void; onOwn: () => void }) {
  return (
    <div className="gb-qcard">
      {prompt && <p className="gb-q-prompt">{prompt}</p>}
      <div className="gb-q" role="group" aria-label={prompt || bm.t("q.label")}>
      {options.map((o) => (
        <Chip key={o.text} suggested={o.suggested} icon={o.suggested ? "nest" : undefined} onClick={() => onAnswer(o.text)}>
          {o.text}
        </Chip>
      ))}
        <Chip icon="text" className="gb-q-own" onClick={onOwn}>
          {bm.t("q.own")}
        </Chip>
      </div>
    </div>
  );
}

/** ready: waits for «Запустить» · running / done: its run · replaced: a newer plan took its place · interrupted: its run stopped or failed */
export type PlanState = "ready" | "running" | "done" | "replaced" | "interrupted";

export function PlanCard({ steps, state, onRun, onEdit }: { steps: string[]; state: PlanState; onRun?: () => void; onEdit?: () => void }) {
  useLang();
  return (
    <div className="gb-plan" data-state={state} data-region="plan">
      <div className="gb-plan-head">
        <Icon name="plan" size={16} className="gb-plan-icon" />
        <span className="gb-plan-title">{steps.length ? bm.t("plan.title", { n: steps.length }) : bm.t("mode.plan")}</span>
        {state === "running" && (
          <Pill tone="agent">
            <span className="gb-arc gb-arc-s" aria-hidden="true" />
            {bm.t("plan.running")}
          </Pill>
        )}
        {state === "done" && <Pill tone="ok">{bm.t("plan.done")}</Pill>}
        {state === "replaced" && <Pill>{bm.t("plan.replaced")}</Pill>}
        {state === "interrupted" && <Pill tone="warn">{bm.t("plan.interrupted")}</Pill>}
      </div>
      {steps.length > 0 && (
        <ol className="gb-plan-steps">
          {steps.map((s, k) => (
            <li key={k} data-state={state === "done" ? "done" : "pending"}>
              <i className="gb-plan-dot" aria-hidden="true" />
              <span>{s}</span>
            </li>
          ))}
        </ol>
      )}
      {state === "ready" && (onRun || onEdit) && (
        <div className="gb-plan-foot">
          {onEdit && (
            <Button size="m" variant="secondary" onClick={onEdit}>
              {bm.t("plan.edit")}
            </Button>
          )}
          {onRun && (
            <Button size="m" variant="agent" kbd="Ctrl+Enter" onClick={onRun}>
              {bm.t("plan.run")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── errors and sign-in

export function TurnError({ m }: { m: BrainMessage }) {
  useLang();
  if (m.auth) return <AuthCard retry={m.retryPrompt ? () => void brainRetry(m) : undefined} inline />;
  const model = getState().prefs.model;
  return (
    <div className="gb-alert turn-error" data-tone="danger" role="alert">
      <Icon name="error" size={16} className="gb-alert-icon" />
      <div className="gb-alert-body">
        <p className="gb-alert-text">{m.error}</p>
        <div className="gb-alert-actions">
          {m.retryPrompt && (
            <Button size="s" variant="secondary" icon="refresh" onClick={() => void brainRetry(m)}>
              {bm.t("retry")}
            </Button>
          )}
          {m.errorKind === "too_long" && (
            <Button size="s" variant="ghost" onClick={() => void brainReset()}>
              {bm.t("err.newThread")}
            </Button>
          )}
          {(m.errorKind === "too_long" || m.errorKind === "overloaded" || m.errorKind === "rate_limit") && model !== "sonnet" && (
            <Button
              size="s"
              variant="ghost"
              onClick={() => {
                setPrefs({ model: "sonnet" });
                toast({ text: bm.t("err.switched", { model: "Sonnet" }), tone: "agent" });
              }}
            >
              {bm.t("err.sonnet")}
            </Button>
          )}
          {(m.detail || m.error) && (
            <Button size="s" variant="ghost" icon="copy" onClick={() => void copyText(m.detail || m.error || "", bm.t("err.copied"))}>
              {bm.t("err.copy")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Sign-in card: Claude Code needs the creator's Claude account. */
export function AuthCard({ retry, inline }: { retry?: () => void; inline?: boolean }) {
  const loggedIn = useBrain((s) => s.loggedIn);
  const signingIn = useBrain((s) => s.signingIn);
  useLang();
  const login = async () => {
    const r = await brainLogin();
    if (r?.message) toast({ text: r.message, tone: r.ok ? "info" : "error" });
  };
  return (
    <div className={`gb-alert gb-auth${inline ? " turn-error" : ""}`} data-tone="agent" role="status">
      <Icon name="key" size={16} className="gb-alert-icon" />
      <div className="gb-alert-body">
        <p className="gb-alert-title">{loggedIn ? bm.t("auth.done") : bm.t("auth.title")}</p>
        {!loggedIn && <p className="gb-alert-text">{signingIn ? bm.t("auth.waiting") : bm.t("auth.text")}</p>}
        <div className="gb-alert-actions">
          {!loggedIn && (
            <Button size="s" variant="primary" icon="external" onClick={() => void login()}>
              {signingIn ? bm.t("auth.again") : bm.t("auth.signin")}
            </Button>
          )}
          {retry && (
            <Button size="s" variant={loggedIn ? "primary" : "ghost"} icon="refresh" onClick={retry}>
              {bm.t("retry")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────── turns

type Block = { kind: "text"; text: string; streaming?: boolean } | { kind: "steps"; tools: ToolItem[] };

/** Checking frames is its own card («Проверка кадров»); everything else is the work around it. */
const familyOf = (t: ToolItem): "look" | "work" | null => (isService(t) ? null : areaOf(t) === "look" ? "look" : "work");

function blocksOf(m: BrainMessage): Block[] {
  const blocks: Block[] = [];
  let family: "look" | "work" | null = null;
  for (const it of m.items) {
    if (it.type === "text") {
      blocks.push({ kind: "text", text: it.text, streaming: it.streaming });
      family = null;
      continue;
    }
    const last = blocks[blocks.length - 1];
    const f = familyOf(it);
    // A run of consecutive calls stays one card until it turns from work to looking (or back);
    // housekeeping calls (service) join whatever card they are in.
    if (last && last.kind === "steps" && (f === null || family === null || f === family)) {
      last.tools.push(it);
      if (f) family = f;
    } else {
      blocks.push({ kind: "steps", tools: [it] });
      family = f;
    }
  }
  return blocks;
}

function footerOf(m: BrainMessage, lang: string): { text: string; title: string } | null {
  if (!m.done || m.error || m.auth) return null;
  const parts: string[] = [];
  // What the creator waited: from sending to the end of the turn (Claude Code's own duration_ms leaves
  // out its start-up, so a cold turn would look faster than it was).
  const waited = m.endedAt && m.at && m.endedAt >= m.at ? m.endedAt - m.at : m.durationMs;
  if (waited) parts.push(seconds(waited / 1000));
  if (typeof m.costUsd === "number" && m.costUsd > 0) parts.push(m.costUsd < 0.01 ? `<$${fmt.formatNumber(lang as "ru", 0.01, { minimumFractionDigits: 2 })}` : `$${fmt.formatNumber(lang as "ru", m.costUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  if (m.model) parts.push(m.model);
  if (!parts.length) return null;
  const u = m.usage;
  const n = (v: number) => fmt.formatNumber(lang as "ru", v);
  const title = [u ? bm.t("foot.tokens", { input: n(u.input + u.cacheRead + u.cacheWrite), cache: n(u.cacheRead), output: n(u.output) }) : "", m.durationMs && m.durationMs !== waited ? bm.t("foot.worked", { time: seconds(m.durationMs / 1000) }) : ""].filter(Boolean).join(" · ");
  return { text: parts.join(" · "), title };
}

export interface TurnContext {
  /** the creator's request of this turn was sent in «План» mode */
  plan: boolean;
  /** state of the turn that ran this plan (plan turns only) */
  planState: PlanState;
  /** this is the newest reply (answer chips and the plan's Run show only here) */
  last: boolean;
  onRunPlan: () => void;
  onEditPlan: () => void;
  onAnswer: (text: string) => void;
  onOwnAnswer: () => void;
}

function TurnImpl({ m, live, ctx }: { m: BrainMessage; live: boolean; ctx: TurnContext }) {
  const lang = useLang();
  const blocks = blocksOf(m);
  const tools = m.items.filter((i): i is ToolItem => i.type === "tool");
  const text = m.items
    .filter((i) => i.type === "text")
    .map((i) => (i as { text: string }).text)
    .join("\n\n");
  const lastText = blocks.map((b) => b.kind === "text").lastIndexOf(true);
  const final = !live && m.done && !m.error && !m.stopped;
  const parts = useMemo(() => {
    const b = blocks[lastText];
    if (!final || !b || b.kind !== "text") return null;
    return parseReply(b.text, { plan: ctx.plan, question: ctx.last });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [final, lastText >= 0 ? (blocks[lastText] as { text: string }).text : "", ctx.plan, ctx.last]);
  const footer = footerOf(m, lang);
  // Only edits that went through pushed an undo snapshot: failed, refused and stopped ones did not.
  const firstEdit = blocks.findIndex((b) => b.kind === "steps" && b.tools.some((t) => mutates(t) && t.status === "done"));
  const edits = tools.filter((t) => mutates(t) && t.status === "done").length;
  const showPlan = ctx.plan && final && (parts?.plan || (ctx.last && ctx.planState === "ready"));
  return (
    <article className="gb-turn" data-turn-id={m.turnId} data-live={live || undefined} aria-busy={live || undefined}>
      <header className="gb-meta">
        <Icon name="coil" size={16} className="gb-meta-coil" />
        <span className="gb-meta-name">Claude</span>
        <time className="gb-meta-time" dateTime={new Date(m.at).toISOString()}>
          {hhmm(m.at, lang)}
        </time>
        {m.stopped && <span className="gb-meta-tag">{bm.t("turn.stopped")}</span>}
        {m.error && !m.stopped && <span className="gb-meta-tag" data-tone="danger">{bm.t("turn.failed")}</span>}
        {text && !live && <IconButton icon="copy" size="s" className="gb-meta-copy" label={bm.t("turn.copy")} onClick={() => void copyText(text, bm.t("turn.copied"))} />}
      </header>
      {blocks.map((b, k) => {
        if (b.kind === "steps")
          return (
            <div key={k} className="gb-block">
              {k === firstEdit && edits > 0 && <CheckpointRow at={m.at} n={edits} />}
              <StepCard tools={b.tools} live={live} />
            </div>
          );
        if (k === lastText && parts) {
          return (
            <div key={k} className="gb-block">
              {parts.body && <Markdown className="gb-prose" text={parts.body} />}
              {showPlan && <PlanCard steps={parts.plan || []} state={ctx.planState} onRun={ctx.last ? ctx.onRunPlan : undefined} onEdit={ctx.last ? ctx.onEditPlan : undefined} />}
              {parts.after && <Markdown className="gb-prose" text={parts.after} />}
            </div>
          );
        }
        return <Markdown key={k} className="gb-prose" text={b.text} streaming={!!b.streaming && live} />;
      })}
      {live && !m.items.length && (
        <p className="gb-thinking">
          <span className="gb-arc" aria-hidden="true" />
          {bm.t("turn.thinking")}
        </p>
      )}
      {!live && <GeneratedGrid tools={tools} />}
      <GazeStrip tools={tools} />
      {parts && <VerifyLines lines={parts.verify} />}
      {parts?.question && (ctx.last ? <QuestionChips prompt={parts.question.prompt} options={parts.question.options} onAnswer={ctx.onAnswer} onOwn={ctx.onOwnAnswer} /> : <p className="gb-q-prompt gb-q-past">{parts.question.prompt}</p>)}
      {m.stopped && (
        <div className="gb-note turn-note">
          <Icon name="pause" size={14} />
          <span>
            {bm.t("stopped.note")}
            {m.endedAt ? ` · ${seconds((m.endedAt - m.at) / 1000)}` : ""}
          </span>
          {m.retryPrompt && (
            <Button size="s" variant="ghost" icon="refresh" onClick={() => void brainRetry(m)}>
              {bm.t("retry")}
            </Button>
          )}
        </div>
      )}
      {(m.error || m.auth) && !live && <TurnError m={m} />}
      {m.error && live && (
        <div className="gb-alert turn-error" data-tone="danger" role="alert">
          <Icon name="error" size={16} className="gb-alert-icon" />
          <p className="gb-alert-text">{m.error}</p>
        </div>
      )}
      {footer && (
        <p className="gb-foot turn-foot" title={footer.title || undefined}>
          {footer.text}
        </p>
      )}
    </article>
  );
}

export const Turn = memo(TurnImpl);

export function UserBubble({ m }: { m: BrainMessage }) {
  const lang = useLang();
  // a turn Gargona started itself (auto: the Fast correction turn): Gargona's words, not the creator's
  if (m.auto)
    return (
      <div className="gb-auto" data-auto-msg="" title={bm.t("auto.note")}>
        <span className="gb-auto-who">
          <Icon name="coil" size={12} />
          {bm.t("auto.who")}
        </span>
        <div className="gb-auto-text">
          <span className="g-sr">{bm.t("auto.note")}: </span>
          {m.text}
        </div>
        <time className="gb-user-time" dateTime={new Date(m.at).toISOString()}>
          {hhmm(m.at, lang)}
        </time>
      </div>
    );
  return (
    <div className="gb-user" data-failed={m.failed || undefined} data-pending={m.pending || undefined}>
      {(m.plan || !!m.chips?.length) && (
        <div className="gb-user-tags">
          {m.plan && (
            <span className="gb-user-tag" data-plan="">
              <Icon name="plan" size={12} />
              {bm.t("turn.planTag")}
            </span>
          )}
          {m.chips?.map((c, k) => (
            <span key={k} className="gb-user-tag">
              {c}
            </span>
          ))}
        </div>
      )}
      <div className="gb-bubble">
        <span className="g-sr">{bm.t("you")}: </span>
        {m.text}
      </div>
      <time className="gb-user-time" dateTime={new Date(m.at).toISOString()}>
        {m.pending ? bm.t("user.sending") : hhmm(m.at, lang)}
      </time>
      {m.failed && (
        <div className="gb-user-fail" role="alert">
          <Icon name="error" size={14} />
          <span>{bm.t("user.notSent", { reason: (m.error || "").replace(/\.$/, "") })}</span>
          <Button size="s" variant="ghost" icon="refresh" onClick={() => void brainRetry(m)}>
            {bm.t("retry")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── Claude Desktop turns

/** Engine method → tool short name («timeline.splitClip» → «timeline_split_clip»). */
const toolOfMethod = (method: string) => method.replace(".", "_").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Engine times in log summaries («0:05.20», «1:02:03.40») → seconds. */
function timesIn(summary: string): number[] {
  return [...summary.matchAll(/(?:(\d+):)?(\d+):(\d{2})\.(\d{2})\b/g)].map((m) => (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 100);
}

const ENGINE_ID = /(?<![\w\\/.:-])[0-9a-f]{12}(?![\w\\/-]|\.\w)/;

/**
 * An action another client (Claude Desktop) took, as a step: what the engine logged (target and
 * summary) becomes the step's input, so it reads, folds and points like the Brain's own steps.
 */
function desktopRow(e: ActivityEntry, project: Project | null): ToolItem {
  const tool = toolOfMethod(e.method);
  const name = `mcp__gargona__${tool}`;
  const input: Record<string, unknown> = { ...(e.target || {}) };
  const s = e.summary || "";
  const times = timesIn(s);
  let m: RegExpMatchArray | null;
  switch (e.method) {
    case "timeline.look":
    case "timeline.splitClip":
    case "timeline.splitAll":
    case "playback.seek":
      if (times.length) input.time = times[0];
      break;
    case "timeline.moveClip":
      if (times.length) input.start = times[0];
      break;
    case "timeline.removeRange":
      if (times.length >= 2) [input.start, input.end] = times;
      break;
    case "timeline.addText":
      if ((m = s.match(/^Added text "(.*)" at/))) input.content = m[1];
      if (times.length) input.start = times[0];
      break;
    case "timeline.addEffect":
      if ((m = s.match(/^Added effect (\S+) to/))) input.type = m[1];
      break;
    case "timeline.setEffect":
    case "timeline.removeEffect":
      if ((m = s.match(ENGINE_ID))) input.effectId = m[0];
      break;
    case "timeline.removeRanges":
      if (times.length) input.removedSeconds = times[times.length - 1];
      break;
    case "project.duplicate":
      if ((m = s.match(/as "(.*)"$/))) input.name = m[1];
      break;
    case "projects.create":
      if ((m = s.match(/^Created project "(.*)"/))) input.name = m[1];
      break;
    case "media.transcriptEdit":
      if ((m = s.match(/→ "(.*)"$/))) input.text = m[1];
      break;
  }
  const known = tr(sm, tool) !== tool;
  return {
    type: "tool",
    id: e.id,
    name,
    input,
    status: e.ok ? "done" : "error",
    result: e.ok ? undefined : s,
    startedAt: e.at,
    endedAt: e.at,
    // Methods the step layer has no words for read like the activity log («Наезд», «Ken Burns»).
    ...(known ? {} : { label: humanActivity(e, project) }),
  } as ToolItem;
}

/** Actions Claude Desktop (or another client) took on the project, as a step card «через Claude Desktop». */
export function DesktopTurn({ entries }: { entries: ActivityEntry[] }) {
  const project = useStore((s) => s.project);
  const lang = useLang();
  const client = entries[0].client || "Claude Desktop";
  const rows = useMemo(() => entries.map((e) => desktopRow(e, project)), [entries, project, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = entries[0].at;
  return (
    <article className="gb-turn" data-desktop="">
      <header className="gb-meta">
        <Icon name="coil" size={16} className="gb-meta-coil" />
        <span className="gb-meta-name">Claude</span>
        {/* every real client is named («через Cursor»), so its actions are never signed as plain Claude;
            Gargona's own service names («UI drive», tests) never show (U1) */}
        {!isServiceClient(client) && <span className="gb-meta-via">{bm.t("steps.via", { client })}</span>}
        <time className="gb-meta-time" dateTime={new Date(at).toISOString()}>
          {hhmm(at, lang)}
        </time>
      </header>
      <StepCard tools={rows} live={false} />
    </article>
  );
}

function shortName(name: string) {
  return name.replace(/^mcp__gargona__/, "");
}
