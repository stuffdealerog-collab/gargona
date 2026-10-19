// The estimate and the run under the canvas (sprint 5a; note 15 §8 «Что видно перед запуском», rules 4–7).
// Before a run: the credits low–high, «Claude ≤ N ток. · контекст ≤ K КБ», the paid Узлы with their
// prices, what is already done (cached, free), the run fields, an optional budget with one line saying what
// it does, a head that may spend another service's credits, a Claude context that will be cut, a Узел above
// its own «Не дороже» (blocks the run), and «Запустить · ≈ N кр. и K задач» (N: the upper bound, what is
// reserved; K: Claude tasks). During a run: «потрачено / зарезервировано» and «Стоп всё» (every running
// Спира stops). After it: what happened in words and «смета против факта». Nothing here moves (statuses
// change by events); no id or error code reaches the screen.
import { Button, NumberScrub, Select, Switch, TextField, fmt, getLang, useLang } from "../../renderer-next";
import { useStore } from "../store";
import type { RunWaiting } from "./api";
import { cardName, credits, noticeText, rangeText } from "./catalog";
import { getSpira, isLive, nodeCard, resumeRun, setBudget, setField, setPane, startRun, stopRun, useSpira } from "./spira-store";
import { sm } from "./spira.messages";

type T = typeof sm.t;

/** The human name of a Узел of the open Спира (its card's label; never its id). */
export function nodeName(t: T, id: string | undefined): string {
  const s = getSpira();
  const n = id ? s.doc?.graph.nodes.find((x) => x.id === id) : undefined;
  return cardName(t, n ? nodeCard(n) : null);
}

const WHY = new Set(["approval", "cap", "reserve", "price_over_reserve", "overspend", "choice", "claude_unavailable", "paid_unknown", "edit_unknown", "head_interrupted", "changed", "interrupted"]);
/** Waits only the person ends, by running the cut-off step again (spira.resume {rerunEdits: true}); a plain resume would wait again. */
const RERUN = new Set(["edit_unknown", "head_interrupted"]);

/**
 * «Продолжить» for a run that waits, or — for a step cut off mid-way (an edit, a head that may have spent) —
 * «Выполнить шаг заново» with the line on what to check first.
 */
export function ContinueButton({ runId, waiting, disabled, at }: { runId: string; waiting: RunWaiting | null | undefined; disabled: boolean; at: "bar" | "journal" }) {
  const t = sm.useT();
  const reason = waiting?.reason ?? "";
  if (RERUN.has(reason))
    return (
      <>
        <Button size="s" variant="primary" disabled={disabled} data-spira-rerun={reason} {...(at === "journal" ? { "data-spira-runrow-continue": "" } : { "data-spira-continue": "" })} onClick={() => void resumeRun(runId, undefined, { rerunEdits: true })}>
          {t("run.rerun")}
        </Button>
        <p className="sp-run-line" data-spira-rerun-note="">
          {t(`run.rerunNote.${reason}` as "run.rerunNote.edit_unknown")}
        </p>
      </>
    );
  return (
    <Button size="s" disabled={disabled} {...(at === "journal" ? { "data-spira-runrow-continue": "" } : { "data-spira-continue": "" })} onClick={() => void resumeRun(runId)}>
      {t("run.continue")}
    </Button>
  );
}

/** Why a run waits or stopped, in words (the engine's reason key; its own sentence carries ids, so it is not shown). */
export function whyText(t: T, w: RunWaiting | null | undefined): string {
  if (!w) return "";
  if (w.reason === "ask") return t("why.ask");
  return WHY.has(w.reason) ? t(`why.${w.reason}` as "why.approval", { node: nodeName(t, w.node) }) : t("why.other");
}

function FieldsRow() {
  const t = sm.useT();
  const lang = useLang();
  const recipe = useSpira((s) => s.doc?.graph.recipe);
  const values = useSpira((s) => s.fields);
  const media = useStore((s) => s.project?.media);
  const fields = recipe?.fields ?? [];
  if (!fields.length) return null;
  return (
    <div className="sp-run-fields" data-spira-fields="">
      <span className="sp-run-label">{t("fields.title")}</span>
      {fields.map((f) => {
        const label = f.label?.[lang as "ru"] || f.label?.ru || f.field;
        if (f.type === "text" || f.type === "data") {
          return (
            <label key={f.field} className="sp-run-field">
              <span>{label}</span>
              <TextField size="s" value={typeof values[f.field] === "string" ? (values[f.field] as string) : ""} onChange={(e) => setField(f.field, e.target.value)} />
            </label>
          );
        }
        const fit = (media ?? []).filter((m) => (f.type === "image" ? m.kind === "image" : f.type === "video" ? m.kind === "motion" || (m.kind !== "image" && m.hasVideo) : f.type === "audio" ? m.kind !== "image" && m.kind !== "motion" && !m.hasVideo && m.hasAudio : true));
        return (
          <div key={f.field} className="sp-run-field">
            <span>{label}</span>
            {fit.length ? (
              <Select size="s" label={label} placeholder={t("fields.pick")} value={typeof values[f.field] === "string" ? (values[f.field] as string) : null} options={fit.map((m) => ({ value: m.id, label: m.name }))} onChange={(v) => setField(f.field, v)} />
            ) : (
              <span className="sp-quiet">{t("fields.none")}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BudgetRow() {
  const t = sm.useT();
  const budget = useSpira((s) => s.budget);
  const est = useSpira((s) => (s.estimateSeq === s.estSeq ? s.estimate : null));
  const live = useSpira((s) => isLive(s.run));
  const on = budget !== null;
  return (
    <div className="sp-run-budget" data-spira-budget={on ? "on" : "off"}>
      <div className="sp-run-budget-head">
        <Switch label={t("budget.label")} checked={on} disabled={live} data-spira-budget-switch="" onChange={(e) => setBudget(e.target.checked ? Math.max(1, Math.ceil(est?.credits?.[1] ?? 10)) : null)} />
        {on && <NumberScrub label={t("budget.label")} value={budget!} min={0} max={100000} step={1} digits={0} unit={t("u.cr")} disabled={live} onChange={(v) => setBudget(v)} />}
      </div>
      <p className="sp-run-hint" data-spira-budget-hint="">
        {on ? t("budget.on") : t("budget.off")}
      </p>
    </div>
  );
}

export function SpiraRunBar() {
  const t = sm.useT();
  useLang();
  const count = useSpira((s) => s.doc?.graph.nodes.length ?? 0);
  const est = useSpira((s) => (s.estimateSeq === s.estSeq ? s.estimate : null));
  const estFailed = useSpira((s) => s.estimateFailed && s.estimateSeq === s.estSeq);
  const run = useSpira((s) => s.run);
  const notice = useSpira((s) => s.runNotice);
  const resuming = useSpira((s) => s.resuming);
  useSpira((s) => s.catalog);
  const live = isLive(run);
  const perNode = est ? Object.entries(est.perNode) : [];
  const paid = perNode.filter(([, x]) => x.paid && x.credits[1] > 0 && !((x.cached ?? 0) >= (x.instances ?? 1)));
  const cached = est?.cachedFree ?? perNode.reduce((n, [, x]) => n + (x.cached ?? 0), 0);
  const high = est?.credits?.[1] ?? 0;
  // a Узел whose one instance may cost more than its own «Не дороже»: the engine refuses the run
  const blocked = !est?.credits || !count || !!est.noQuote || est.fitsCap === false || !!est.overCapNode;
  const num = (n: number) => fmt.formatNumber(getLang(), n, { maximumFractionDigits: 0 });
  const tasks = est ? (est.claudeTasks ?? perNode.reduce((n, [, x]) => n + (x.claudeTasks ?? 0), 0)) : 0;
  // what note 15 §8/§15 says must be seen before a run: a head that may spend another service's credits,
  // a Claude task whose context will be cut (the engine's lines, in words; one line per head)
  const third = [...new Set(perNode.map(([id, x]) => x.thirdPartyLine ?? (est?.thirdParty?.some((h) => h.node === id) ? t("est.thirdParty", { node: nodeName(t, id) }) : "")).filter(Boolean))];
  const cut = perNode.filter(([, x]) => x.contextLine).map(([id, x]) => `${nodeName(t, id)} · ${x.contextLine}`);

  let estimateBody: React.ReactNode;
  if (!count) estimateBody = <p className="sp-quiet">{t("est.empty")}</p>;
  else if (estFailed) estimateBody = <p className="sp-run-warn" data-spira-est-failed="">{t("est.failed")}</p>;
  else if (!est) estimateBody = <p className="sp-quiet">{t("est.loading")}</p>;
  else
    estimateBody = (
      <>
        <p className="sp-run-credits g-num" data-spira-est-credits="">
          {high > 0 ? t("est.credits", { credits: rangeText(est.credits!) }) : t("est.free")}
        </p>
        {(est.claudeMaxTokens ?? 0) > 0 && (
          <p className="sp-run-line g-num" data-spira-est-claude="">
            {t("est.claude", { tokens: num(est.claudeMaxTokens!), kb: num(est.claudeContextKB ?? 0) })}
          </p>
        )}
        <p className="sp-run-line" data-spira-est-paid="">
          {paid.length ? `${t("est.paid")}: ${paid.map(([id, x]) => `${nodeName(t, id)} · ${rangeText(x.credits)} ${t("u.cr")}`).join(", ")}` : t("est.paidNone")}
        </p>
        {cached > 0 && (
          <p className="sp-run-line" data-spira-est-cached="">
            {t("est.cached", { n: cached })}
          </p>
        )}
        {third.map((line) => (
          <p key={line} className="sp-run-line" data-spira-est-third="">
            {line}
          </p>
        ))}
        {cut.map((line) => (
          <p key={line} className="sp-run-line" data-spira-est-context="">
            {line}
          </p>
        ))}
        {est.noQuote && <p className="sp-run-warn">{t("est.noQuote")}</p>}
        {est.fitsCap === false && <p className="sp-run-warn">{t("est.overCap")}</p>}
        {est.overCapNode && (
          <p className="sp-run-warn" data-spira-est-overcap="">
            {t("est.overCapNode", { node: nodeName(t, est.overCapNode.node), high: credits(est.overCapNode.high), cap: credits(est.overCapNode.cap) })}
          </p>
        )}
      </>
    );

  const after = run && !live;
  const vs = run?.estimate ? t("run.vsFact", { estimate: rangeText(run.estimate), spent: credits(run.spent) }) : "";
  return (
    <section className="sp-run" aria-label={t("est.title")} data-spira-run="" data-phase={run?.phase ?? "idle"}>
      <div className="sp-run-est" data-spira-estimate="">
        <h3 className="sp-run-label">{t("est.title")}</h3>
        {estimateBody}
      </div>
      <div className="sp-run-mid">
        <FieldsRow />
        <BudgetRow />
      </div>
      <div className="sp-run-go">
        {live ? (
          <>
            <p className="sp-run-phase" role="status" data-spira-phase={run!.phase}>
              {t(`phase.${run!.phase}` as "phase.running")}
            </p>
            <p className="sp-run-money g-num" data-spira-money="">
              {t("run.money", { spent: credits(run!.spent), reserved: credits(run!.reserved) })}
            </p>
            <Button size="s" variant="danger" icon="stop" disabled={run!.phase === "stopping"} data-spira-stop="" onClick={() => void stopRun()}>
              {run!.phase === "stopping" ? t("run.stopping") : t("run.stop")}
            </Button>
          </>
        ) : (
          <>
            {after && (
              <>
                <p className="sp-run-phase" role="status" data-spira-phase={run!.phase}>
                  {t(`phase.${run!.phase}` as "phase.done")}
                </p>
                {vs && (
                  <p className="sp-run-money g-num" data-spira-vs-fact="">
                    {vs}
                  </p>
                )}
                {run!.miss && <p className="sp-run-line">{t("run.miss")}</p>}
                {run!.waiting && run!.phase !== "done" && (
                  <p className="sp-run-line" data-spira-why="">
                    {whyText(t, run!.waiting)}
                  </p>
                )}
                {run!.unknownPaid.length > 0 ? (
                  <Button size="s" data-spira-to-journal="" onClick={() => setPane("journal")}>
                    {t("u.title")}
                  </Button>
                ) : (
                  (run!.phase === "waiting" || run!.phase === "interrupted") &&
                  run!.runId && (
                    <ContinueButton runId={run!.runId!} waiting={run!.waiting} disabled={!!resuming} at="bar" />
                  )
                )}
              </>
            )}
            <Button variant="primary" size="s" icon="play" disabled={blocked} data-spira-run-btn="" onClick={() => void startRun()}>
              {/* note 19 §5: «≈ 30 кр. и 1 задача» when the run has Claude tasks */}
              {!est?.credits ? t("run.plain") : high > 0 ? (tasks > 0 ? t("run.tasks", { credits: credits(high), n: tasks }) : t("run", { credits: credits(high) })) : tasks > 0 ? t("run.freeTasks", { n: tasks }) : t("run.free")}
            </Button>
          </>
        )}
        {notice && (
          <p className="sp-run-warn" role="alert" data-spira-run-notice="">
            {noticeText(t, notice)}
          </p>
        )}
      </div>
    </section>
  );
}
