// The run journal of the open Спира (sprint 5a; note 15 §8 rule 7, 13 №390): its runs (spira.runs), newest
// first — who started each, when, what happened in words, the money. A paid call of unknown outcome gets a
// card that explains the money — the request reached the provider, the generation may have started, so its
// credits are not returned automatically — with «Отправить заново» (a new paid call, confirmed in a second
// step that shows its price; the engine asks once more for it as a new spend, whoever started the run, and
// the note says so) and «Пропустить». The decision is spira.resume {runId, unknownPaid: {inst: resend | skip}}
// through the window's own bridge (source "ui"; the engine refuses it from anyone else): one request at a
// time, one per call.
import { useEffect, useRef, useState } from "react";
import { Button, useLang } from "../../renderer-next";
import type { RunView, UnknownPaid } from "./api";
import { credits, ddmm, noticeText, rangeText } from "./catalog";
import { isLive, loadRuns, resendCredits, resumeRun, useSpira } from "./spira-store";
import { ContinueButton, nodeName, whyText } from "./SpiraRunBar";
import { sm } from "./spira.messages";

type T = typeof sm.t;

function whenText(t: T, ms: number | undefined): string {
  if (ms === undefined) return "";
  const d = new Date(ms);
  const date = ddmm(ms);
  return date ? t("j.when", { date, time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }) : "";
}

function whoText(t: T, by: RunView["by"]): string {
  return by.source === "ui" ? t("ask.you") : by.source === "claude" ? t("ask.claude", { client: by.client || "Claude" }) : t("ask.system");
}

/** The confirm's «Да, отправить» says nothing for this long after it appears (a double click on «Отправить заново» never confirms). */
export const RESEND_ARM_MS = 600;


function UnknownCard({ r, u }: { r: RunView; u: UnknownPaid }) {
  const t = sm.useT();
  const sent = useSpira((s) => s.decided[`${r.runId}|${u.inst}`]);
  const busy = useSpira((s) => !!s.resuming || isLive(s.run));
  // the price may come with a later estimate
  useSpira((s) => (s.estimateSeq === s.estSeq ? s.estimate : null));
  // «Отправить заново» is two steps: the first shows what it costs, the second (armed after a moment) sends
  const [confirm, setConfirm] = useState(false);
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  useEffect(() => {
    armedRef.current = false;
    setArmed(false);
    if (!confirm) return;
    const id = window.setTimeout(() => {
      armedRef.current = true;
      setArmed(true);
    }, RESEND_ARM_MS);
    return () => window.clearTimeout(id);
  }, [confirm]);
  const price = resendCredits(u);
  const off = !!sent || busy;
  return (
    <div className="sp-unknown" role="group" aria-label={t("u.title")} data-spira-unknown="" data-sent={sent}>
      <h4 className="sp-unknown-title">{t("u.title")}</h4>
      <p className="sp-unknown-node">{t("u.node", { node: nodeName(t, u.node) })}</p>
      <p className="sp-unknown-text" data-spira-unknown-text="">
        {t("u.text")}
      </p>
      {confirm && !sent ? (
        <div className="sp-unknown-confirm" role="group" aria-label={t("u.resend")} data-spira-resend-confirm="">
          <p className="sp-unknown-ask g-num" data-spira-resend-price={price ?? ""}>
            {price !== undefined ? t("u.confirm", { credits: credits(price) }) : t("u.confirm.noPrice")}
          </p>
          <div className="sp-unknown-actions">
            <Button key={`back-${u.inst}`} size="s" disabled={off} data-spira-resend-back="" onClick={() => setConfirm(false)}>
              {t("u.confirm.back")}
            </Button>
            <Button
              key={`yes-${u.inst}`}
              size="s"
              variant="primary"
              disabled={off || !armed}
              data-spira-resend-yes=""
              data-armed={armed || undefined}
              // Enter never confirms a spend (the №435 rule of the ask card)
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onClick={() => armedRef.current && void resumeRun(r.runId, { [u.inst]: "resend" })}
            >
              {t("u.confirm.yes")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="sp-unknown-actions">
          <Button size="s" variant="primary" disabled={off} data-spira-resend="" onClick={() => setConfirm(true)}>
            {t("u.resend")}
          </Button>
          <Button size="s" disabled={off} data-spira-skip="" onClick={() => void resumeRun(r.runId, { [u.inst]: "skip" })}>
            {t("u.skip")}
          </Button>
        </div>
      )}
      {/* the engine asks for every resend (a new spend, outside the run's plan), so the note promises that question */}
      <p className="sp-unknown-note" data-spira-resend-note="asks">{`${t("u.resendNote")} ${t("u.skipNote")}`}</p>
    </div>
  );
}

function RunRow({ r }: { r: RunView }) {
  const t = sm.useT();
  const resuming = useSpira((s) => s.resuming);
  const live = useSpira((s) => isLive(s.run));
  const meta = [whenText(t, r.startedAt ?? r.updatedAt), whoText(t, r.by), r.step ? t("j.step", { node: nodeName(t, r.step) }) : ""].filter(Boolean).join(" · ");
  const money = [t("j.spent", { spent: credits(r.spent) }), r.estimate ? t("j.estimate", { estimate: rangeText([r.estimate.low, r.estimate.high]) }) : ""].filter(Boolean).join(" · ");
  // a question still open makes a running run «ждёт вашего ответа»; a stopped one says why it stopped
  const why = r.status === "running" ? (r.waiting ? t("why.ask") : "") : r.status !== "done" ? whyText(t, r.waiting) : "";
  return (
    <li className="sp-runrow" data-spira-runrow={r.status}>
      <div className="sp-runrow-head">
        <span className="sp-runrow-status">{t(`phase.${r.status}` as "phase.done")}</span>
        <span className="sp-runrow-money g-num">{money}</span>
      </div>
      <p className="sp-runrow-meta">{meta}</p>
      {why && (
        <p className="sp-runrow-why" data-spira-runrow-why="">
          {why}
        </p>
      )}
      {r.unknownPaid.map((u) => (
        <UnknownCard key={u.inst} r={r} u={u} />
      ))}
      {!r.unknownPaid.length && (r.status === "waiting" || r.status === "interrupted") && (
        <ContinueButton runId={r.runId} waiting={r.waiting} disabled={!!resuming || live} at="journal" />
      )}
    </li>
  );
}

export function SpiraJournal() {
  const t = sm.useT();
  useLang();
  const runs = useSpira((s) => s.runs);
  const st = useSpira((s) => s.runsState);
  const notice = useSpira((s) => s.journalNotice);
  return (
    <section className="sp-journal" aria-label={t("j.title")} data-spira-journal="">
      <h2 className="sp-pane-title">{t("j.title")}</h2>
      {notice && (
        <p className="sp-quiet" role="status" data-spira-journal-notice="">
          {noticeText(t, notice)}
        </p>
      )}
      {(st === "loading" || st === "idle") && !runs.length && <p className="sp-quiet">{t("j.loading")}</p>}
      {st === "unavailable" && <p className="sp-quiet">{t("list.unavailable")}</p>}
      {st === "failed" && (
        <div className="sp-quiet" role="alert">
          <p>{t("j.error")}</p>
          <Button size="s" onClick={() => void loadRuns()}>
            {t("list.retry")}
          </Button>
        </div>
      )}
      {st === "ready" && !runs.length && <p className="sp-quiet">{t("j.empty")}</p>}
      {runs.length > 0 && (
        <ul className="sp-runs">
          {runs.map((r) => (
            <RunRow key={r.runId} r={r} />
          ))}
        </ul>
      )}
    </section>
  );
}
