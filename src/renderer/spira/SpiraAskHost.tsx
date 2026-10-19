// The person's yes for a paid Узел of a running Спира (sprint 5a; the №435 pattern of CloudConfirm.tsx,
// money checklist №461). The main process asks on the "spira" channel ({type: "ask", ask} and
// {type: "askDone", askId}, contract E) and this card answers with spira.approve {askId, runId, yes}.
// It asks in the window's own words («Запустить «Kling 2.1» в спире «…»? Не больше 12 кр.»: never the
// engine's sentence with a Узел id) and shows who started the run («Вы» / «Claude · клиент»), the Спира,
// the Узел, the model, the price and «Не больше N кр.» (a yes covers at most N: the instance's upper bound),
// and «ещё N» while more questions wait.
//
// Money rules of the card:
//   - only a click (or Space) on «Да» says yes: Enter never does — focus starts on the question's text,
//     not on a button, and Enter on «Да» is swallowed;
//   - one yes is one question: when an answer brings the next waiting question into the open card, focus
//     moves to that question's text, its «Да» is a new button, armed only ARM_MS after the question
//     reached the screen — a double click or a Space meant for the question before never approves the
//     next one; a question already answered sends nothing a second time;
//   - a spend question without credits has no «Да» at all: nothing paid starts without a price; the
//     questions without our money (files from outside the project, a head with another service's
//     credits: kind import / head) say a plain «Да»;
//   - «Нет», Esc and ✕ answer no at once;
//   - when the time runs out the card closes and sends NOTHING: the main process has already counted it
//     as a no, and a late answer must not look like a yes;
//   - nothing here talks about credits coming back: an unknown outcome is the run journal's business.
// No motion of its own (note 27 Х1–Х3): the Dialog's registered open/close fade only; the countdown is text.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Dialog } from "../../renderer-next";
import { askOf, onSpiraEvent, spiraCall, type SpiraAsk } from "./api";
import { FAL_TYPE, cardName, modelLine, modelWords } from "./catalog";
import { getSpira, loadCatalog, nodeCard, useSpira } from "./spira-store";
import { sm } from "./spira.messages";

/** Questions waiting, oldest first (the card shows the first). */
let queue: SpiraAsk[] = [];
const listeners = new Set<() => void>();
const ping = () => listeners.forEach((l) => l());

/** A new question (the channel's ask, or the dev hook). Expired, duplicate or malformed ones are dropped. */
export function pushAsk(x: unknown): void {
  const a = askOf(x);
  if (!a || a.expiresAt <= Date.now() || queue.some((q) => q.askId === a.askId)) return;
  queue = [...queue, a];
  ping();
  // the card names the model and the Узел by the catalogue's words: make sure it is here
  void loadCatalog();
}

/** The question is over (answered here or elsewhere, timed out): it leaves the screen. */
export function dropAsk(id: unknown): void {
  if (typeof id !== "string" || !queue.some((q) => q.askId === id)) return;
  queue = queue.filter((q) => q.askId !== id);
  ping();
}

export function waitingAsks(): string[] {
  return queue.map((q) => q.askId);
}

/** «Да» of a question that has just reached the screen says nothing for this long (ms). */
export const ASK_ARM_MS = 600;

/** A spend question can be said yes to only with its price on the screen (a yes covers that amount). */
const priced = (a: SpiraAsk) => a.kind !== "spend" || (Number.isFinite(a.credits) && a.credits > 0);
const spend = (a: SpiraAsk) => a.kind === "spend";

async function answer(a: SpiraAsk, yes: boolean): Promise<void> {
  // answered already (the second click of a double click, in the same task as the first): nothing again
  if (!queue.some((q) => q.askId === a.askId)) return;
  dropAsk(a.askId);
  // too late: the main process already took the silence as a no; a late click sends nothing
  if (Date.now() >= a.expiresAt) return;
  if (yes && !priced(a)) return;
  const r = await spiraCall("spira.approve", { askId: a.askId, runId: a.runId, yes });
  // the answer did not get through (not «too late»: that is a result, not an error): the run still waits,
  // so the question comes back while it has time left — a fresh «Да», armed again after ASK_ARM_MS
  if (r.error && a.expiresAt - Date.now() > 1500) pushAsk(a);
}

export function onAskEvent(e: any): void {
  if (!e || typeof e !== "object") return;
  if (e.type === "ask") pushAsk(e.ask ?? e);
  else if (e.type === "askDone") dropAsk(e.askId ?? e.id);
}

/** The words the card can say for an ask: what the window knows of the open Спира first, else the ask's own; never an id. */
function namesOf(a: SpiraAsk): { spira?: string; node?: string; model?: string } {
  const s = getSpira();
  const fileId = a.spiraId ?? a.spira;
  const doc = s.doc?.id === fileId ? s.doc : null;
  // `spira` is a name only when the run did not come from a file (no spiraId)
  const spira = a.spiraName || doc?.graph.name || s.list.find((x) => x.id === fileId)?.name || (!a.spiraId && a.spira && !s.list.some((x) => x.id === a.spira) ? a.spira : undefined);
  const node = doc?.graph.nodes.find((n) => n.id === a.node);
  const ownCard = node ? nodeCard(node) : null;
  const modelCard = a.model ? s.catalog.find((c) => c.model === a.model) : null;
  // «Любая модель fal»: the model is an endpoint of fal's catalogue, named by its title (never its id)
  const falTitle = a.model ? s.falTitles[a.model] : undefined;
  const model = modelCard ? modelLine(sm.t, modelCard) : falTitle && (node?.type === FAL_TYPE || !node) ? falTitle : undefined;
  return {
    spira,
    // the window's own words for a Узел of the open Спира; else the ask's (a model's English title: its name part)
    node: ownCard ? cardName(sm.t, ownCard) : a.nodeLabel ? modelWords(sm.t, a.nodeLabel).name : undefined,
    model,
  };
}

/**
 * The card's sentence, never an id. A spend question is said in the window's own words from the names it
 * knows (the engine's sentence names the Узел by its id); it says «не больше N» — a yes covers at most N.
 * The other kinds keep the asker's sentence with every Узел id of the open Спира replaced by its name; a
 * sentence that would still carry an id is not shown (the rows say who, what and where).
 */
function sentenceOf(t: typeof sm.t, a: SpiraAsk, names: { spira?: string; node?: string }): string {
  if (a.kind === "spend") {
    if (!priced(a)) return "";
    const v = { credits: a.credits, node: names.node ?? "", spira: names.spira ?? "" };
    return names.node && names.spira ? t("ask.q", v) : names.node ? t("ask.q.node", v) : names.spira ? t("ask.q.spira", v) : t("ask.q.bare", v);
  }
  let text = a.text;
  if (!text) return "";
  // only the open Спира's own Узлы (the same ids name other Узлы in another Спира)
  const s = getSpira();
  const doc = s.doc && s.doc.id === (a.spiraId ?? a.spira) ? s.doc : null;
  const ids = new Map<string, string>();
  for (const n of doc?.graph.nodes ?? []) ids.set(n.id, cardName(t, nodeCard(n)));
  if (a.node && names.node) ids.set(a.node, names.node);
  text = text.replace(/«([A-Za-z0-9_-]{1,64})»/g, (m, id: string) => (ids.has(id) ? `«${ids.get(id)}»` : m));
  // an id left (a Узел this window cannot name): the sentence goes, the rows stay
  if ((a.node && text.includes(`«${a.node}»`)) || /«n\d+»/.test(text)) return "";
  return text;
}

/** Mounted once (Root): the question over Home, the workspace and the Spira window. */
export function SpiraAskHost() {
  const t = sm.useT();
  const [, force] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // the names come from the catalogue and the open Спира: redraw when they arrive
  useSpira((s) => s.catalog);
  useSpira((s) => s.falTitles);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    const off = onSpiraEvent(onAskEvent);
    // the questions already waiting (asked while this window booted, or before a reload): one call per
    // mount, not a poll; an app without the command answers with an error and the channel brings new ones
    void spiraCall("spira.asks", {}).then((r) => {
      for (const q of Array.isArray(r?.result?.waiting) ? r.result.waiting : []) pushAsk(q);
    });
    return off;
  }, []);

  const a = queue[0];
  const aid = a?.askId ?? null;
  // «Да» is armed ASK_ARM_MS after a question reaches the head of the queue (the ref is what a click
  // checks: it is right even before React has drawn the disabled button)
  const armedRef = useRef<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    armedRef.current = null;
    setArmed(null);
    if (!aid) return;
    // the next question in the same open card: focus goes to its text, never stays on a button of the
    // question before (the Dialog's initialFocus runs only when it opens)
    const body = bodyRef.current;
    if (body && body.isConnected && document.activeElement !== body) body.focus({ preventScroll: true });
    const id = window.setTimeout(() => {
      armedRef.current = aid;
      setArmed(aid);
    }, ASK_ARM_MS);
    return () => window.clearTimeout(id);
  }, [aid]);
  // the countdown: one text change per second; the last tick closes the card and sends nothing
  useEffect(() => {
    if (!a) return;
    const left = a.expiresAt - Date.now();
    if (left <= 0) {
      dropAsk(a.askId);
      return;
    }
    const step = left % 1000 || 1000;
    const id = window.setTimeout(() => {
      if (Date.now() >= a.expiresAt) dropAsk(a.askId);
      else setNow(Date.now());
    }, Math.min(step, left));
    return () => window.clearTimeout(id);
  }, [a, now]);

  // the closing fade still shows the last question (the Dialog keeps its content ~230 ms)
  const last = useRef<SpiraAsk | null>(null);
  if (a) last.current = a;
  const q = a ?? last.current;
  if (!q) return null;
  const sec = Math.max(0, Math.ceil((q.expiresAt - Math.max(now, Date.now())) / 1000));
  const ok = priced(q);
  const isArmed = !!a && armed === a.askId;
  const names = namesOf(q);
  const sentence = sentenceOf(t, q, names);
  const who = q.by.source === "ui" ? t("ask.you") : q.by.source === "claude" ? t("ask.claude", { client: q.by.client || "Claude" }) : t("ask.system");
  const rows: [string, string, string][] = [
    ["who", t("ask.who"), who],
    ...(names.spira ? [["spira", t("ask.spira"), names.spira] as [string, string, string]] : []),
    ...(names.node ? [["node", t("ask.node"), names.node] as [string, string, string]] : []),
    ...(names.model ? [["model", t("ask.model"), names.model] as [string, string, string]] : []),
    ...(q.priceLine ? [["price", t("ask.price"), q.priceLine] as [string, string, string]] : []),
  ];
  return (
    <Dialog
      open={!!a}
      onClose={() => a && void answer(a, false)}
      title={spend(q) ? t("ask.title") : t("ask.title.other")}
      className="sp-ask"
      closeLabel={t("close")}
      initialFocus="[data-spira-ask-body]"
      footer={
        <>
          {/* keyed by the question: a button of the question before (and its focus) never serves the next */}
          <Button key={`no-${q.askId}`} data-spira-ask-no="" onClick={() => a && void answer(a, false)}>
            {t("ask.no")}
          </Button>
          {ok && (
            <Button
              key={`yes-${q.askId}`}
              variant="primary"
              data-spira-ask-yes=""
              data-armed={isArmed || undefined}
              disabled={!isArmed}
              // Enter never says yes (a stray Enter from the field the person was typing in)
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onClick={() => a && armedRef.current === a.askId && void answer(a, true)}
            >
              {spend(q) ? t("ask.yes", { credits: q.credits }) : t("ask.yes.plain")}
            </Button>
          )}
        </>
      }
    >
      <div key={q.askId} ref={bodyRef} className="sp-ask-body" tabIndex={-1} data-spira-ask={q.askId} data-spira-ask-body="" data-priced={ok || undefined}>
        {sentence && (
          <p className="sp-ask-text" data-spira-ask-text="">
            {sentence}
          </p>
        )}
        <dl className="sp-ask-facts">
          {rows.map(([id, dt, dd]) => (
            <div key={id} data-spira-ask-row={id}>
              <dt>{dt}</dt>
              <dd>{dd}</dd>
            </div>
          ))}
          {ok && spend(q) && (
            <div data-spira-ask-row="credits">
              <dt>{t("ask.credits")}</dt>
              <dd className="g-num" data-spira-ask-credits={q.credits}>
                {t("ask.credits.n", { credits: q.credits })}
              </dd>
            </div>
          )}
        </dl>
        {!ok && (
          <p className="sp-ask-warn" role="alert">
            {t("ask.noPrice")}
          </p>
        )}
        <p className="sp-ask-note g-num" data-spira-ask-left={sec}>
          {t("ask.timer", { s: sec })}
        </p>
        {ok && <p className="sp-ask-note">{t("ask.yesOnly")}</p>}
        {queue.length > 1 && (
          <p className="sp-ask-note" data-spira-ask-more={queue.length - 1}>
            {t("ask.more", { n: queue.length - 1 })}
          </p>
        )}
      </div>
    </Dialog>
  );
}
