// The built-in «Облако» head (E6.2 UI; note 03): models for the creator's region with the price before
// launch — «оптом $X · у нас N кр.» (the open markup of note 04) — a prompt, «Запустить за N кр.», and the
// jobs: each result is imported into the project as an asset with its generation passport by the cloud
// client (stream 5, src/main/cloud*.ts → cloud.models / cloud.balance / cloud.generate / cloud.job /
// cloud.cancel, the same methods the MCP tools of src/mcp/cloud-tools.ts call). Buying credits is only
// in the site cabinet (owner's rule): the card links there in words, never sells. Without the cloud
// client in this build the card says so and offers nothing.
//
// Money rules of the card: nothing runs without a price on screen (a model without one cannot be
// launched); a refund is shown only when the server reports it, with its amount when it gives one
// (27 §2.7 «Не вышло · 8 кр. вернулись»); «Отменить» keeps asking until the server says the job ended —
// a started job may still be billed by the provider, and the card says so when the result does.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Icon, Select } from "../../renderer-next";
import { cm } from "../ws/cloud.messages";

type Kind = "image" | "video" | "voice" | "music" | "sfx";
const KINDS: Kind[] = ["image", "video", "voice", "music", "sfx"];

/** A model as the cloud client lists it (tolerant: the contract v1 shapes of stream 5). */
export interface CloudModel {
  id: string;
  kind?: Kind;
  label?: string;
  name?: string;
  price?: { usd?: number; wholesaleUsd?: number; credits?: number; text?: string } | null;
  available?: boolean;
  reason?: string;
}
type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export interface CloudJob {
  id: string;
  status: JobStatus;
  progress?: number;
  label?: string;
  media?: { id: string; name: string } | null;
  error?: string;
  /** The server reported the credits came back (and how many, when it says). */
  refunded?: boolean;
  refundCredits?: number;
  /** The server reported a started job may still be billed by the provider. */
  billed?: boolean;
  /** «Отменить» was pressed: the card waits for the server's final status. */
  cancelling?: boolean;
  cancelError?: string;
}

type Call = (method: string, params?: unknown) => Promise<{ result?: any; error?: string }>;
const rpcCall: Call = (m, p) => window.gargona.rpc(m, p);
let call: Call = rpcCall;

/** What the card learnt this session (models per kind, the balance): a tab switch does not ask again. */
const cache: { models: Map<Kind, { list: CloudModel[] } | { off: true } | { error: string }>; balance: number | null | undefined } = { models: new Map(), balance: undefined };

// Tests swap the editor's methods (window.__gargonaCloud.mock) to drive the card without a gateway. A
// packaged build never installs the hook: no page script can replace the call that spends credits.
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaCloud = {
    mock: (fn: Call | null) => {
      call = fn || rpcCall;
      cache.models.clear();
      cache.balance = undefined;
    },
  };

const unknownMethod = (e?: string) => !!e && /unknown command|not available|no cloud/i.test(e);
const shortOfCredits = (e?: string) => !!e && /insufficient|not enough|кредит|credits?\b.*(low|short|need)|402/i.test(e);

function modelsOf(r: any): CloudModel[] {
  const list = Array.isArray(r) ? r : Array.isArray(r?.models) ? r.models : [];
  return list.filter((m: any) => m && typeof m.id === "string");
}
function creditsOf(b: any): number | null {
  if (typeof b?.total === "number") return b.total;
  if (typeof b?.credits === "number") return b.credits;
  if (Array.isArray(b?.buckets)) return b.buckets.reduce((n: number, x: any) => n + (Number(x?.credits) || 0), 0);
  return null;
}
/** The gateway's job statuses (jobs/service.ts) and the client's, in the card's words. */
function statusOf(s: unknown): JobStatus | null {
  switch (s) {
    case "queued":
      return "queued";
    case "submitted":
    case "running":
      return "running";
    case "succeeded":
    case "done":
      return "done";
    case "failed":
    case "refunded":
      return "failed";
    case "canceled":
    case "cancelled":
      return "cancelled";
    default:
      return null;
  }
}
const FINAL: JobStatus[] = ["done", "failed", "cancelled"];
/** A job (or a cancel result) as the cloud client reports it; only what it says is taken. */
export function jobOf(r: any): Partial<CloudJob> & { id?: string } {
  const j = r?.job && typeof r.job === "object" ? { ...r.job, ...r } : r || {};
  const id = j.jobId ?? j.id;
  const out: Partial<CloudJob> & { id?: string } = {};
  if (typeof id === "string") out.id = id;
  const st = statusOf(j.status);
  if (st) out.status = st;
  if (typeof j.progress === "number") out.progress = j.progress;
  const media = j.media ?? (j.mediaId ? { id: j.mediaId, name: j.name || j.mediaId } : null);
  if (media) out.media = media;
  if (typeof j.error === "string" && j.error) out.error = j.error;
  const refund = j.refund && typeof j.refund === "object" ? j.refund : null;
  const n = Number(refund?.credits ?? j.refundedCredits ?? j.refunded_credits);
  if (Number.isFinite(n) && n > 0) out.refundCredits = n;
  if (j.refunded === true || j.status === "refunded" || refund?.ok === true || out.refundCredits !== undefined) out.refunded = true;
  if (j.billed === true || j.charged === true || j.mayBeBilled === true) out.billed = true;
  return out;
}

function priceText(m: CloudModel | undefined, t: ReturnType<typeof cm.useT>): string {
  const p = m?.price;
  if (!p) return "";
  if (p.text) return p.text;
  const usd = p.wholesaleUsd ?? p.usd;
  if (usd !== undefined && p.credits !== undefined) return t("price", { usd: String(usd), credits: p.credits });
  if (p.credits !== undefined) return t("price.credits", { credits: p.credits });
  return "";
}

/** What a finished (or cancelled) job says about the money, only from what the server reported. */
function jobState(j: CloudJob, t: ReturnType<typeof cm.useT>): string {
  if (j.cancelling && !FINAL.includes(j.status)) return t("job.cancelling");
  let s = t(`job.${j.status}` as "job.done");
  if (j.status === "running" && typeof j.progress === "number") s += ` · ${Math.round(j.progress * 100)} %`;
  if (j.status === "failed" || j.status === "cancelled") {
    if (j.refundCredits !== undefined) s += ` · ${t("refund.n", { n: j.refundCredits })}`;
    else if (j.refunded) s += ` · ${t("refund.yes")}`;
    if (j.billed) s += ` · ${t("billed")}`;
  }
  return s;
}

export default function CloudHead() {
  const t = cm.useT();
  const [kind, setKind] = useState<Kind>("image");
  const cached = cache.models.get(kind);
  const [state, setStateCard] = useState<{ off?: boolean; error?: string; list: CloudModel[] } | null>(cached ? ("off" in cached ? { off: true, list: [] } : "error" in cached ? { error: cached.error, list: [] } : { list: cached.list }) : null);
  const [model, setModel] = useState<string | null>(null);
  const [credits, setCredits] = useState<number | null>(cache.balance ?? null);
  const [prompt, setPrompt] = useState("");
  const [jobs, setJobs] = useState<CloudJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<{ text: string; short: boolean } | null>(null);
  const poll = useRef<number>(0);

  const loadBalance = useCallback(async (force = false) => {
    if (!force && cache.balance !== undefined) return setCredits(cache.balance);
    const b = await call("cloud.balance", {});
    cache.balance = b && !b.error ? creditsOf(b.result) : null;
    setCredits(cache.balance);
  }, []);

  const load = useCallback(
    async (k: Kind, force = false) => {
      let entry = force ? undefined : cache.models.get(k);
      if (!entry) {
        const r = await call("cloud.models", { kind: k });
        if (r?.error) entry = unknownMethod(r.error) ? { off: true } : { error: r.error };
        else entry = { list: modelsOf(r?.result).filter((m) => !m.kind || m.kind === k) };
        // an error is not remembered: the next visit asks again
        if (!("error" in entry)) cache.models.set(k, entry);
      }
      const next = "off" in entry ? { off: true, list: [] } : "error" in entry ? { error: entry.error, list: [] } : { list: entry.list };
      setStateCard(next);
      setModel((cur) => (cur && next.list.some((m) => m.id === cur) ? cur : next.list.find((m) => m.available !== false)?.id ?? null));
      if (!("off" in entry)) await loadBalance();
    },
    [loadBalance],
  );
  useEffect(() => {
    void load(kind);
  }, [kind, load]);

  // jobs move by the cloud client's answers; the card asks once a second while one is open (no animation)
  useEffect(() => {
    const open = jobs.filter((j) => !FINAL.includes(j.status));
    if (!open.length) return;
    poll.current = window.setTimeout(async () => {
      const next = await Promise.all(
        jobs.map(async (j) => {
          if (FINAL.includes(j.status)) return j;
          const r = await call("cloud.job", { jobId: j.id });
          if (r?.error) return j;
          const u = jobOf(r.result);
          return { ...j, ...u, id: j.id, status: u.status ?? j.status };
        }),
      );
      setJobs(next);
      // a job that ended changes the balance (a capture or a refund): ask the server again
      if (next.some((j, i) => FINAL.includes(j.status) && !FINAL.includes(jobs[i].status))) void loadBalance(true);
    }, 1000);
    return () => window.clearTimeout(poll.current);
  }, [jobs, loadBalance]);

  if (state === null)
    return (
      <section className="ch" data-cloud-head="" data-available="loading" aria-busy="true">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <p className="ch-hint">{t("loading")}</p>
      </section>
    );
  if (state.off)
    return (
      <section className="ch" data-cloud-head="" data-available="false">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <p className="ch-hint">{t("unavailable")}</p>
      </section>
    );

  const models = state.list;
  const m = models.find((x) => x.id === model);
  const cost = m?.price?.credits;
  const priced = typeof cost === "number" && Number.isFinite(cost);
  const short = priced && credits !== null && credits < cost!;
  const run = async () => {
    if (!m || !priced || !prompt.trim() || busy) return;
    setBusy(true);
    setRunError(null);
    try {
      const r = await call("cloud.generate", { kind, model: m.id, prompt: prompt.trim() });
      if (!r || r.error) {
        const text = String(r?.error || t("error.run"));
        setRunError({ text, short: shortOfCredits(text) });
        if (shortOfCredits(text)) void loadBalance(true);
        return;
      }
      const j = jobOf(r.result);
      if (j.id) {
        setJobs((js) => [{ status: "queued" as JobStatus, ...j, id: j.id!, label: prompt.trim().slice(0, 60) }, ...js].slice(0, 6));
        setPrompt("");
        void loadBalance(true);
      } else setRunError({ text: t("error.run"), short: false });
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (j: CloudJob) => {
    setJobs((js) => js.map((x) => (x.id === j.id ? { ...x, cancelling: true, cancelError: undefined } : x)));
    const r = await call("cloud.cancel", { jobId: j.id });
    setJobs((js) =>
      js.map((x) => {
        if (x.id !== j.id) return x;
        if (!r || r.error) return { ...x, cancelling: false, cancelError: String(r?.error || t("error.run")) };
        const u = jobOf(r.result);
        // the server's word: a final status ends the job here; otherwise polling goes on until it says so
        return { ...x, ...u, id: x.id, status: u.status ?? x.status, cancelling: true };
      }),
    );
  };

  return (
    <section className="ch" data-cloud-head="" data-available="true">
      <header className="ch-head">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <span className="ch-balance g-num" data-cloud-balance="">{credits !== null ? t("balance", { n: credits }) : t("balance.unknown")}</span>
      </header>
      <p className="ch-hint">{t("lede")}</p>
      {/* a select, not a segmented row: the card lives in a 320 px island */}
      <Select label={t("prompt")} value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}` as "kind.image") }))} />
      {state.error ? (
        <p className="ch-warn" role="alert" data-cloud-error="models">
          {t("error.models", { reason: state.error.replace(/\.$/, "") })}
        </p>
      ) : models.length ? (
        <Select
          label={t("model")}
          value={model}
          onChange={setModel}
          options={models.map((x) => ({ value: x.id, label: `${x.label || x.name || x.id} · ${priceText(x, t) || t("price.unknown")}`, disabled: x.available === false }))}
        />
      ) : (
        <p className="ch-hint">{t("noModels")}</p>
      )}
      {m && (
        <p className="ch-price" data-cloud-price={priced ? "" : "unknown"}>
          {priced ? priceText(m, t) : t("price.unknown.long")}
        </p>
      )}
      <textarea className="g-input ch-prompt" rows={2} value={prompt} placeholder={t("prompt.ph")} aria-label={t("prompt")} onChange={(e) => setPrompt(e.target.value)} />
      {(short || runError?.short) && (
        <p className="ch-warn" role="status" data-cloud-short="">
          {short ? t("need", { n: cost! }) : runError!.text} · {t("topup")}
        </p>
      )}
      {runError && !runError.short && (
        <p className="ch-warn" role="alert" data-cloud-error="run">
          {t("error.runWith", { reason: runError.text.replace(/\.$/, "") })}
        </p>
      )}
      <Button size="s" variant="primary" icon="wand" loading={busy} disabled={!m || !priced || !prompt.trim() || busy || short} onClick={() => void run()} data-cloud-run="">
        {priced ? t("run", { credits: cost! }) : t("run.noPrice")}
      </Button>
      {jobs.length > 0 && (
        <ul className="ch-jobs">
          {jobs.map((j) => (
            <li key={j.id} className="ch-job" data-cloud-job={j.status} data-refunded={j.refunded || undefined}>
              <span className="ch-job-label">{j.label || j.id}</span>
              <span className="ch-job-state">{jobState(j, t)}</span>
              {!FINAL.includes(j.status) && !j.cancelling && (
                <Button size="s" variant="ghost" onClick={() => void cancel(j)} data-cloud-cancel="">
                  {t("cancel")}
                </Button>
              )}
              {j.cancelError && (
                <span className="ch-job-error" role="alert">
                  {t("cancel.error", { reason: j.cancelError.replace(/\.$/, "") })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
