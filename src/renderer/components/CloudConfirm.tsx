// The creator's yes for a Gargona Cloud generation someone else asks for (E6.2; 13 №239, №286–№293, №340):
// Claude Desktop, Claude Code, any MCP client over the bridge, or Gargona's cloud brain above a task's
// allowance. The main process asks (src/main/cloud-confirm.ts: the cloud.confirm event, 120 s, no answer is
// a no) and this dialog answers with cloud.confirmAnswer {id, yes}. It shows who asks, what, the price line
// «оптом / у нас» as the server wrote it, the per-unit line of a model priced by the second, minute,
// characters or megapixels («8 с × 12 кр.», also the server's words), the credits, and a countdown. The yes
// is for exactly those credits: the job carries them as its ceiling (maxCredits).
//
// Money rules of the dialog:
//   - only a click (or Space) on «Да» says yes: Enter never does — focus starts on the question, not on a
//     button, and Enter on «Да» is swallowed;
//   - one yes is one question: when an answer brings the next waiting question into the same open dialog,
//     focus goes to that question's text (never stays on a «Да»), its «Да» is a new button, and it is armed
//     only ARM_MS after the question reached the screen — a double click or a Space meant for the question
//     before never approves the next one; a question already answered sends nothing a second time;
//   - a question without a price (or without credits) has no «Да» at all: nothing starts without a price;
//   - «Нет», Esc and ✕ answer no at once (the client hears it without waiting for the timeout);
//   - when the time runs out the dialog closes and sends NOTHING: the main process has already counted it
//     as a no, and a late answer must not look like a yes.
// No motion of its own (27 Х1–Х3): the Dialog's registered open/close fade only; the countdown is text.
//
// Events reach the window on the "cloud" channel ({type: "confirm", request} and {type: "confirmDone", id}),
// forwarded by the main process (src/main/index.ts and the preload's channel list, stream 1). Without that
// channel this build cannot hear the question. Every mount asks cloud.confirms once (one call, not a poll)
// for the questions already waiting: asked while the window was still booting, or before a reload.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Dialog } from "../../renderer-next";
import { cm } from "../ws/cloud.messages";

export interface CloudConfirmRequest {
  id: string;
  client: string;
  kind: string;
  model: string;
  credits: number;
  priceLine: string;
  expiresAt: number;
  text?: string;
  left?: number;
  /** A per-unit price: «8 с × 12 кр.» in the creator's language (the main process writes it). */
  unitLine?: string;
}

type Call = (method: string, params?: unknown) => Promise<{ result?: any; error?: string }>;
const rpcCall: Call = (m, p) => window.gargona.rpc(m, p);
let call: Call = rpcCall;

/** Questions waiting, oldest first (the dialog shows the first). */
let queue: CloudConfirmRequest[] = [];
const listeners = new Set<() => void>();
const ping = () => listeners.forEach((l) => l());

const KINDS = new Set(["image", "video", "voice", "music", "sfx", "3d"]);

/** A question as the main process sends it; anything malformed is dropped (no dialog for garbage). */
function requestOf(x: any): CloudConfirmRequest | null {
  if (!x || typeof x !== "object" || typeof x.id !== "string" || !x.id || x.id.length > 120) return null;
  const expiresAt = Number(x.expiresAt);
  if (!Number.isFinite(expiresAt)) return null;
  const credits = typeof x.credits === "number" && Number.isFinite(x.credits) && x.credits >= 0 ? x.credits : NaN;
  return {
    id: x.id,
    client: typeof x.client === "string" && x.client.trim() ? x.client.trim().slice(0, 64) : "External",
    kind: typeof x.kind === "string" ? x.kind.slice(0, 24) : "",
    model: typeof x.model === "string" ? x.model.slice(0, 120) : "",
    credits,
    priceLine: typeof x.priceLine === "string" ? x.priceLine.trim().slice(0, 200) : "",
    expiresAt,
    ...(typeof x.text === "string" ? { text: x.text.slice(0, 400) } : {}),
    ...(typeof x.left === "number" && Number.isFinite(x.left) ? { left: x.left } : {}),
    ...(typeof x.unitLine === "string" && x.unitLine.trim() ? { unitLine: x.unitLine.trim().slice(0, 200) } : {}),
  };
}

/** A new question (the cloud.confirm event, or cloud.confirms after a reload). */
export function pushConfirm(x: unknown): void {
  const r = requestOf(x);
  if (!r || r.expiresAt <= Date.now() || queue.some((q) => q.id === r.id)) return;
  queue = [...queue, r];
  ping();
}

/** The question is over (answered here, answered elsewhere, timed out): it leaves the screen. */
export function dropConfirm(id: unknown): void {
  if (typeof id !== "string" || !queue.some((q) => q.id === id)) return;
  queue = queue.filter((q) => q.id !== id);
  ping();
}

/** The price is on screen: the line the server wrote and the credits. Without both there is no «Да». */
const priced = (r: CloudConfirmRequest) => !!r.priceLine && Number.isFinite(r.credits);

/** «Да» of a question that has just reached the screen says nothing for this long (ms). */
export const ARM_MS = 600;

async function answer(r: CloudConfirmRequest, yes: boolean): Promise<void> {
  // answered already (the second click of a double click, in the same task as the first): nothing again
  if (!queue.some((q) => q.id === r.id)) return;
  dropConfirm(r.id);
  // too late: the main process already took the silence as a no; a late click sends nothing
  if (Date.now() >= r.expiresAt) return;
  if (yes && !priced(r)) return;
  await call("cloud.confirmAnswer", { id: r.id, yes });
}

function onCloudEvent(e: any): void {
  if (!e || typeof e !== "object") return;
  if (e.type === "confirm") pushConfirm(e.request ?? e);
  else if (e.type === "confirmDone") dropConfirm(e.id);
}

// Tests drive the dialog without a gateway (push a question, catch the answer). A packaged build never
// installs the hook: no page script can push a question or swap the call that answers it.
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaCloudConfirm = {
    push: pushConfirm,
    done: dropConfirm,
    event: onCloudEvent,
    waiting: () => queue.map((q) => q.id),
    mock: (fn: Call | null) => {
      call = fn || rpcCall;
    },
  };

/** Mounted once (Root): the question over Home, the workspace and the Fast view. */
export function CloudConfirmHost() {
  const t = cm.useT();
  const [, force] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    let off: () => void = () => {};
    try {
      off = window.gargona.on("cloud", onCloudEvent);
    } catch {
      // a main process without the channel: it cannot ask here, so there is nothing to read either
      return;
    }
    // the questions already waiting (asked while this window booted, or before a reload): one call per
    // mount, not a poll — a question asked before the channel listened would otherwise time out as a no
    void Promise.resolve()
      .then(() => call("cloud.confirms", {}))
      .then((r) => {
        for (const q of Array.isArray(r?.result?.waiting) ? r.result.waiting : []) pushConfirm(q);
      })
      .catch(() => {
        /* an app without the list: the channel still brings new questions */
      });
    return off;
  }, []);

  const r = queue[0];
  const rid = r?.id ?? null;
  // «Да» is armed ARM_MS after a question reaches the head of the queue (the ref is what a click checks:
  // it is right even before React has drawn the disabled button)
  const armedRef = useRef<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    armedRef.current = null;
    setArmed(null);
    if (!rid) return;
    // the next question in the same open dialog: focus goes to its text, never stays on a button of the
    // question before (the Dialog's initialFocus runs only when it opens)
    const body = bodyRef.current;
    if (body && body.isConnected && document.activeElement !== body) body.focus({ preventScroll: true });
    const id = window.setTimeout(() => {
      armedRef.current = rid;
      setArmed(rid);
    }, ARM_MS);
    return () => window.clearTimeout(id);
  }, [rid]);
  // the countdown: one text change per second; the last tick closes the dialog and sends nothing
  useEffect(() => {
    if (!r) return;
    const left = r.expiresAt - Date.now();
    if (left <= 0) {
      dropConfirm(r.id);
      return;
    }
    const step = left % 1000 || 1000;
    const id = window.setTimeout(() => {
      if (Date.now() >= r.expiresAt) dropConfirm(r.id);
      else setNow(Date.now());
    }, Math.min(step, left));
    return () => window.clearTimeout(id);
  }, [r, now]);

  // the closing fade still shows the last question (the Dialog keeps its content ~230 ms)
  const last = useRef<CloudConfirmRequest | null>(null);
  if (r) last.current = r;
  const q = r ?? last.current;
  if (!q) return null;
  const sec = Math.max(0, Math.ceil((q.expiresAt - Math.max(now, Date.now())) / 1000));
  const kind = KINDS.has(q.kind) ? t(`kind.${q.kind}` as "kind.image") : q.kind;
  const what = [kind, q.model].filter(Boolean).join(" · ");
  const ok = priced(q);
  const isArmed = !!r && armed === r.id;
  return (
    <Dialog
      open={!!r}
      onClose={() => r && void answer(r, false)}
      title={t("confirm.title")}
      className="cc"
      initialFocus="[data-cloud-confirm-body]"
      footer={
        <>
          {/* keyed by the question: a button of the question before (and its focus) never serves the next */}
          <Button key={`no-${q.id}`} data-cloud-confirm-no="" onClick={() => r && void answer(r, false)}>
            {t("confirm.no")}
          </Button>
          {ok && (
            <Button
              key={`yes-${q.id}`}
              variant="primary"
              icon="wand"
              data-cloud-confirm-yes=""
              data-armed={isArmed || undefined}
              disabled={!isArmed}
              // Enter never says yes (a stray Enter from the field the creator was typing in)
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onClick={() => r && armedRef.current === r.id && void answer(r, true)}
            >
              {t("confirm.yes", { credits: q.credits })}
            </Button>
          )}
        </>
      }
    >
      <div key={q.id} ref={bodyRef} className="cc-body" tabIndex={-1} data-cloud-confirm={q.id} data-cloud-confirm-body="" data-priced={ok || undefined}>
        <p className="cc-who">{t("confirm.asks", { client: q.client })}</p>
        <dl className="cc-facts">
          {what && (
            <div>
              <dt>{t("confirm.what")}</dt>
              <dd>{what}</dd>
            </div>
          )}
          <div>
            <dt>{t("confirm.price")}</dt>
            <dd className="g-num" data-cloud-confirm-price="">
              {q.priceLine || "—"}
            </dd>
          </div>
          {q.unitLine && (
            <div>
              <dt>{t("confirm.units")}</dt>
              <dd className="g-num" data-cloud-confirm-units="">
                {q.unitLine}
              </dd>
            </div>
          )}
          {Number.isFinite(q.credits) && (
            <div>
              <dt>{t("confirm.credits")}</dt>
              <dd className="g-num" data-cloud-confirm-credits={q.credits}>
                {t("confirm.credits.n", { credits: q.credits })}
              </dd>
            </div>
          )}
        </dl>
        {typeof q.left === "number" && <p className="cc-note">{t("confirm.left", { left: q.left })}</p>}
        {!ok && (
          <p className="cc-warn" role="alert">
            {t("confirm.noPrice")}
          </p>
        )}
        <p className="cc-timer g-num" data-cloud-confirm-left={sec}>
          {t("confirm.timer", { s: sec })}
        </p>
        {ok && <p className="cc-note">{t("confirm.yesOnly")}</p>}
        {queue.length > 1 && <p className="cc-note">{t("confirm.more", { n: queue.length - 1 })}</p>}
      </div>
    </Dialog>
  );
}
