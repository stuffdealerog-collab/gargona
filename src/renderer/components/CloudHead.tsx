// The built-in «Облако» head (E6.2 UI; note 03): models for the creator's region with the price before
// launch — «оптом $X · у нас N кр.» (the open markup of note 04) — a prompt, «Запустить за N кр.», and the
// jobs: each result is imported into the project as an asset with its generation passport by the cloud
// client (stream 5, src/main/cloud*.ts → cloud.models / cloud.balance / cloud.generate / cloud.job /
// cloud.cancel, the same methods the MCP tools of src/mcp/cloud-tools.ts call). Buying credits is only
// in the site cabinet (owner's rule): the card links there in words, never sells. Without the cloud
// client in this build the card says so and offers nothing.
//
// Money rules of the card: nothing runs without a price on screen (a model without one has no start
// button at all); a model the gateway cannot serve in the creator's region runs only as the substitute
// it names, with the substitute's price and text (д) of note 23 §2.5 (allowSubstitute); a refund is
// shown only when the server reports it, with its amount when it gives one (27 §2.7 «Не вышло · 8 кр.
// вернулись»); the owner's local generator says so («Локальная генерация: fal по вашему ключу», never
// the key); «Отменить» keeps asking until the server says the job ended —
// a started job may still be billed by the provider, and the card says so when the result does; a launch the
// gateway did not confirm («unknown»: the job may exist) says so, asks for the balance again and never offers the
// same launch again by one more click (13 №400).
//
// The owner's local generator takes up to a minute to start (its first start migrates its database): the
// card says «Запускаю локальный генератор…» at once (static text, no spinner, note 27 X3), asks
// cloud.status every 3 s and lists the models by itself when it is ready; a failed start says why in words
// with «Ещё раз» (cloud.status {retry: true}); Gargona's own gateway out of reach (cloud.status failed with
// local: false) says «the cloud is not available» with «Ещё раз» instead. No raw error code ever reaches the screen: every refusal
// code of cloud.* has its own line (err.<code>), an unknown code a generic one.
//
// In the owner's local mode (cloud.status ownerLocal) the card also offers «Любая модель fal» (FalAny below):
// fal's whole catalogue on the owner's own key, priced by fal's estimate («оптом $X · ваш ключ fal») before
// the run button appears, the price on the button the run's maxCredits. Never shown anywhere else.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Icon, Select } from "../../renderer-next";
import { cm } from "../ws/cloud.messages";

type Kind = "image" | "video" | "voice" | "music" | "sfx" | "3d";
const KINDS: Kind[] = ["image", "video", "voice", "music", "sfx", "3d"];

/** A model as the cloud client lists it (tolerant: the contract v1 shapes of stream 5). */
export interface CloudModel {
  id: string;
  kind?: Kind;
  label?: string;
  name?: string;
  price?: { usd?: number; wholesaleUsd?: number; credits?: number; text?: string } | null;
  available?: boolean;
  reason?: string;
  /** Not served in the creator's region through our account: the gateway's substitute and its price (23 §2.5 (д)). */
  substitute?: { model: string; credits: number } | null;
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

/** What the card learnt this session (models per kind, the balance, the owner's local mode): a tab switch does not ask again. */
const cache: { models: Map<Kind, { list: CloudModel[] } | { off: true } | { error: string }>; balance: number | null | undefined; local: string[] | null; ownerLocal?: boolean } = { models: new Map(), balance: undefined, local: null };

// Tests swap the editor's methods (window.__gargonaCloud.mock) to drive the card without a gateway. A
// packaged build never installs the hook: no page script can replace the call that spends credits.
if (typeof window !== "undefined" && !window.gargona?.app?.packaged)
  (window as any).__gargonaCloud = {
    mock: (fn: Call | null) => {
      call = fn || rpcCall;
      cache.models.clear();
      cache.balance = undefined;
      cache.local = null;
      cache.ownerLocal = undefined;
    },
  };

/**
 * The owner's local generator (the gateway on this computer, GARGONA_LOCAL_GEN): the answer says so with
 * `local` (true, or {providers}) or `endpoint: "local"`. Only short provider names are shown — anything
 * that could be a key (long, with «:» or «/») is never put on screen. null: Gargona's own servers.
 */
export function localOf(r: any): string[] | null {
  const l = r?.local;
  if (l === true || r?.endpoint === "local") return [];
  if (!l || typeof l !== "object") return null;
  const names = Array.isArray(l.providers) ? l.providers : [l.provider];
  return [...new Set<string>(names.filter((p: unknown): p is string => typeof p === "string" && /^[A-Za-z][A-Za-z0-9 ._-]{0,23}$/.test(p)))].slice(0, 4);
}

/** The substitute the gateway offers for a model it cannot serve in the creator's region (23 §2.5 (д)). */
function subOf(m: CloudModel | undefined): { model: string; credits: number } | null {
  const s = m?.available === false ? m.substitute : null;
  return s && typeof s.model === "string" && s.model && typeof s.credits === "number" && Number.isFinite(s.credits) && s.credits >= 0 ? s : null;
}

const unknownMethod = (e?: string) => !!e && /unknown command|not available|no cloud/i.test(e);
const shortOfCredits = (e?: string) => !!e && /insufficient|not enough|кредит|credits?\b.*(low|short|need)|402/i.test(e);

/** The refusal codes the card has words for: cloud.ts's and the gateway's (cloud-head.ts CLOUD_NOT_STARTED, sprint 5a's, the job calls'). */
export const CLOUD_ERROR_CODES = [
  "invalid_params",
  "unknown_model",
  "region_closed",
  "no_route",
  "insufficient_credits",
  "moderation_cooldown",
  "unsupported_inputs",
  "kind_mismatch",
  "no_quote",
  "cloud_unavailable",
  "cloud_starting",
  "unauthorized",
  "account_on_hold",
  "not_confirmed",
  "price_changed",
  "local_only",
  "upload_failed",
  "input_too_large",
  "input_too_large_local",
  "upload_not_found",
  "upload_expired",
  "gateway_changed",
  "network",
  "timeout",
  "not_cancelable",
] as const;
type CloudErrorCode = (typeof CLOUD_ERROR_CODES)[number];
/** The local generator's reason keys (cloud-local.ts LocalGatewayReason) the card has words for. */
const LOCAL_REASONS = ["no_node", "no_gateway", "timeout", "crashed", "busy", "spawn", "health", "exited", "stopped"] as const;

/**
 * The code a cloud.* error starts with ("cloud_starting: …", "Error: no_quote: …"), or null for a sentence
 * without one. A single word counts only when the card knows it (network, timeout, unauthorized): «Note: …»
 * is a sentence.
 */
export function codeOf(e?: string): string | null {
  const m = /^(?:Error:\s*)?([a-z][a-z0-9]*(?:_[a-z0-9]+)*):(?:\s|$)/.exec(String(e || "").trim());
  if (!m) return null;
  return m[1].includes("_") || (CLOUD_ERROR_CODES as readonly string[]).includes(m[1]) ? m[1] : null;
}

/** A cloud.* error in the creator's words: a known code's line, a generic line for any other code, a plain sentence as it came. */
function errorText(e: string | undefined, t: ReturnType<typeof cm.useT>): string {
  const code = codeOf(e);
  if (!code) return String(e || t("error.run"));
  return (CLOUD_ERROR_CODES as readonly string[]).includes(code) ? t(`err.${code as CloudErrorCode}` as "err.no_quote") : t("err.generic");
}

/** The local generator's reason key in words (an unknown key: «the details are in the app log»). */
function reasonText(key: string | undefined, t: ReturnType<typeof cm.useT>): string {
  return key && (LOCAL_REASONS as readonly string[]).includes(key) ? t(`local.why.${key}` as "local.why.timeout") : t("local.why.other");
}

/** How often the card asks whether the local generator is ready, and when it stops waiting. */
const RETRY_MS = 3000;
const START_CAP_MS = 180_000;

type GatewayState = { starting: true } | { down: string } | { off: true } | { ready: true } | { unavailable: true };

/**
 * What a cloud_starting / cloud_unavailable answer means for the card: cloud.status says where the gateway
 * is (starting; the local generator failed or stopped, with a reason key; Gargona's gateway out of reach —
 * failed with local: false; ready or remote: there now, ask again at once; off). Without cloud.status (an
 * older main) the error's own code and its «reason=<key>» decide.
 */
async function gatewayStateOf(raw: string): Promise<GatewayState> {
  const s = await call("cloud.status", {});
  const st = s && !s.error ? s.result : null;
  if (st?.state === "starting") return { starting: true };
  if (st?.state === "ready" || st?.state === "remote") return { ready: true };
  if ((st?.state === "failed" || st?.state === "stopped") && st.local === false) return { unavailable: true };
  if (st?.state === "failed" || st?.state === "stopped") return { down: typeof st.reason === "string" ? st.reason : st.state };
  if (st?.state === "off") return { off: true };
  if (codeOf(raw) === "cloud_starting") return { starting: true };
  const why = /\breason=([a-z_]+)\s*$/.exec(raw)?.[1];
  if (why) return { down: why };
  return /GARGONA_LOCAL_GEN|local gateway/.test(raw) ? { down: "other" } : { off: true };
}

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
  // a 3D model is no medium: cloud.job lists its .glb under files[] (the project's assets, with its passport)
  const file = Array.isArray(j.files) && j.files[0] && typeof j.files[0].name === "string" ? j.files[0] : null;
  const media = j.media ?? (j.mediaId ? { id: j.mediaId, name: j.name || j.mediaId } : file ? { id: String(file.refId || file.name), name: file.name } : null);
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

/**
 * The card's state: off (no cloud here), starting (the local generator; `seq` moves on with every ask),
 * down (it failed: the reason key), unavailable (Gargona's gateway out of reach: «Ещё раз» asks again),
 * error (the models call's raw error, put in words when shown), or the list.
 */
type CardState = { off?: boolean; starting?: number; down?: string; unavailable?: boolean; error?: string; list: CloudModel[] };

/** A launch's answer «unknown» (cloud.generate: the job may exist, its answer was lost). */
const unconfirmed = (r: any) => r?.status === "unknown" && !r?.jobId;
/** The fal input field an invalid_params refusal names (falInput.<name>: ASCII only, fal's field shape), or null. */
export function falFieldOf(e?: string): string | null {
  if (codeOf(e) !== "invalid_params") return null;
  return /\b(?:falInput|input)\.([A-Za-z_][A-Za-z0-9_]{0,63})\b/.exec(String(e))?.[1] ?? null;
}

/** A fal endpoint as cloud.fal.models lists it. */
interface FalModel {
  endpointId: string;
  title?: string;
}
/** What the card needs of cloud.fal.schema: the field names, the required ones, the file fields, where a prompt goes, what it makes. */
interface FalSchemaView {
  endpointId: string;
  kind?: Kind;
  fields: string[];
  required: string[];
  files: string[];
  promptField: "prompt" | "text" | null;
  /** false: the endpoint delivers no file Gargona takes (no price, no run). */
  runs: boolean;
}
function falSchemaView(r: any, endpointId: string): FalSchemaView | null {
  const props = r?.input?.properties;
  if (!props || typeof props !== "object") return null;
  const fields = Object.keys(props).slice(0, 64);
  const required: string[] = Array.isArray(r.input.required) ? r.input.required.filter((x: unknown): x is string => typeof x === "string") : [];
  const files: string[] = Array.isArray(r.fileFields) ? r.fileFields.map((f: any) => f?.field).filter((x: unknown): x is string => typeof x === "string") : [];
  const promptField = fields.includes("prompt") && !files.includes("prompt") ? "prompt" : fields.includes("text") && !files.includes("text") ? "text" : null;
  return { endpointId, ...(KINDS.includes(r.kind) ? { kind: r.kind as Kind } : {}), fields, required, files, promptField, runs: r.runs !== false };
}

/**
 * «Любая модель fal» (the owner's local mode only: cloud.status says ownerLocal): fal's whole catalogue on the
 * owner's own key through the local gateway. «Найти» lists endpoints and opens the first one's schema; a prompt
 * (when the endpoint takes one) and the other fields as JSON; «Узнать цену» asks cloud.fal.estimate («оптом $X ·
 * ваш ключ fal»); «Запустить за N кр.» runs cloud.generate {model: "fal.any"} with that price as maxCredits. A
 * changed input needs a new price; a refusal is in words, never its code (an invalid_params one names the field).
 * A launch the gateway did not confirm («unknown»: the job may exist) says so, drops the price and asks for the
 * balance: running again takes a new price and a deliberate click (13 №400).
 */
function FalAny({ kind, onJob, onUnknown }: { kind: Kind; onJob: (j: Partial<CloudJob> & { id: string }, label: string) => void; onUnknown: () => void }) {
  const t = cm.useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [list, setList] = useState<FalModel[] | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [schema, setSchema] = useState<FalSchemaView | null>(null);
  const [prompt, setPrompt] = useState("");
  const [extra, setExtra] = useState("");
  const [est, setEst] = useState<{ credits: number; line: string; key: string } | null>(null);
  const [busy, setBusy] = useState<"" | "find" | "schema" | "estimate" | "run">("");
  const [error, setError] = useState<string | null>(null);
  const [unsure, setUnsure] = useState(false);
  const inputKey = JSON.stringify([endpoint, prompt.trim(), extra.trim()]);
  const priced = !!est && est.key === inputKey;

  /** The input as typed: the JSON fields and the prompt in the endpoint's prompt field; null: the JSON is not an object. */
  const inputOf = (): Record<string, unknown> | null => {
    let o: unknown = {};
    if (extra.trim()) {
      try {
        o = JSON.parse(extra);
      } catch {
        return null;
      }
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const out = { ...(o as Record<string, unknown>) };
    if (schema?.promptField && prompt.trim()) out[schema.promptField] = prompt.trim();
    return out;
  };
  const pick = async (id: string) => {
    setEndpoint(id);
    setSchema(null);
    setEst(null);
    setError(null);
    setUnsure(false);
    setBusy("schema");
    try {
      const r = await call("cloud.fal.schema", { endpointId: id });
      if (!r || r.error) return setError(String(r?.error || t("error.run")));
      const s = falSchemaView(r.result, id);
      if (!s) return setError(t("error.run"));
      setSchema(s);
    } finally {
      setBusy("");
    }
  };
  const find = async () => {
    if (busy) return;
    setError(null);
    setBusy("find");
    let found: FalModel[] = [];
    try {
      const r = await call("cloud.fal.models", q.trim() ? { q: q.trim() } : {});
      if (!r || r.error) return setError(String(r?.error || t("error.run")));
      found = (Array.isArray(r.result?.models) ? r.result.models : []).filter((m: any) => m && typeof m.endpointId === "string").slice(0, 50);
      setList(found);
    } finally {
      setBusy("");
    }
    if (found.length) await pick(found[0].endpointId);
  };
  const estimate = async () => {
    if (!schema || busy) return;
    const input = inputOf();
    if (!input) return setError("fal.json");
    setError(null);
    setUnsure(false);
    setBusy("estimate");
    try {
      const r = await call("cloud.fal.estimate", { endpointId: schema.endpointId, input });
      if (!r || r.error) return setError(String(r?.error || t("error.run")));
      const c = r.result?.credits;
      if (typeof c !== "number" || !Number.isFinite(c) || c < 0) return setError("no_quote: no price");
      setEst({ credits: c, line: typeof r.result?.priceLine === "string" ? r.result.priceLine : "", key: inputKey });
    } finally {
      setBusy("");
    }
  };
  const run = async () => {
    if (!schema || !est || !priced || busy) return;
    const input = inputOf();
    if (!input) return setError("fal.json");
    setError(null);
    setBusy("run");
    try {
      // the price on the button is the ceiling: a grown price stops it (price_changed)
      const r = await call("cloud.generate", { kind: schema.kind ?? kind, model: "fal.any", falEndpoint: schema.endpointId, falInput: input, maxCredits: est.credits });
      if (!r || r.error) return setError(String(r?.error || t("error.run")));
      if (unconfirmed(r.result)) {
        // the job may exist: no live run button for it — a new price and a deliberate click to run again
        setEst(null);
        setUnsure(true);
        onUnknown();
        return;
      }
      const j = jobOf(r.result);
      if (!j.id) return setError(t("error.run"));
      onJob({ ...j, id: j.id }, `${schema.endpointId}${prompt.trim() ? ` · ${prompt.trim().slice(0, 40)}` : ""}`);
      setEst(null);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="ch-fal" data-cloud-fal={open ? "open" : "closed"}>
      <Button size="s" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-cloud-fal-open="">
        {open ? t("fal.close") : t("fal.open")}
      </Button>
      {open && (
        <>
          <p className="ch-hint">{t("fal.lede")}</p>
          <input
            className="g-input ch-fal-q"
            value={q}
            placeholder={t("fal.search.ph")}
            aria-label={t("fal.search")}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void find();
            }}
            data-cloud-fal-q=""
          />
          <Button size="s" variant="secondary" loading={busy === "find"} disabled={!!busy} onClick={() => void find()} data-cloud-fal-find="">
            {t("fal.find")}
          </Button>
          {list && !list.length && (
            <p className="ch-hint" data-cloud-fal-none="">
              {t("fal.none")}
            </p>
          )}
          {list && list.length > 0 && <Select label={t("fal.endpoint")} value={endpoint} onChange={(v) => void pick(v)} options={list.map((m) => ({ value: m.endpointId, label: m.title ? `${m.title} · ${m.endpointId}` : m.endpointId }))} />}
          {busy === "schema" && <p className="ch-hint">{t("fal.loading")}</p>}
          {schema && (
            <>
              <p className="ch-hint" data-cloud-fal-fields="">
                {t("fal.fields", { fields: schema.fields.map((f) => (schema.required.includes(f) ? `${f}*` : f)).join(", ") })}
              </p>
              {schema.files.length > 0 && <p className="ch-hint">{t("fal.files", { fields: schema.files.join(", ") })}</p>}
              {!schema.runs && (
                <p className="ch-warn" role="status" data-cloud-fal-nofile="">
                  {t("fal.noFile")}
                </p>
              )}
              {schema.runs && schema.promptField && <textarea className="g-input ch-fal-prompt" rows={2} value={prompt} placeholder={t("prompt.ph")} aria-label={t("prompt")} onChange={(e) => setPrompt(e.target.value)} data-cloud-fal-prompt="" />}
              {schema.runs && <textarea className="g-input ch-fal-input" rows={2} value={extra} placeholder='{"seed": 7}' aria-label={t("fal.input")} onChange={(e) => setExtra(e.target.value)} spellCheck={false} data-cloud-fal-input="" />}
              {schema.runs && (
                <Button size="s" variant="secondary" loading={busy === "estimate"} disabled={!!busy} onClick={() => void estimate()} data-cloud-fal-estimate="">
                  {t("fal.estimate")}
                </Button>
              )}
              {unsure && (
                <p className="ch-warn" role="alert" data-cloud-fal-unknown="">
                  {t("run.unknown")}
                </p>
              )}
              {schema.runs && priced && (
                <>
                  <p className="ch-price" data-cloud-fal-price="">
                    {t("fal.price", { line: est!.line, credits: est!.credits })}
                  </p>
                  <Button size="s" variant="primary" icon="wand" loading={busy === "run"} disabled={!!busy} onClick={() => void run()} data-cloud-fal-run="">
                    {t("fal.run", { credits: est!.credits })}
                  </Button>
                </>
              )}
            </>
          )}
          {error && (
            <p className="ch-warn" role="alert" data-cloud-fal-error="" data-cloud-fal-field={falFieldOf(error) ?? undefined}>
              {error === "fal.json"
                ? t("fal.error", { reason: t("fal.json") })
                : falFieldOf(error)
                  ? t("fal.errorField", { reason: errorText(error, t).replace(/\.$/, ""), field: falFieldOf(error)! })
                  : t("fal.error", { reason: errorText(error, t).replace(/\.$/, "") })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

export default function CloudHead() {
  const t = cm.useT();
  const [kind, setKind] = useState<Kind>("image");
  const cached = cache.models.get(kind);
  const [state, setStateCard] = useState<CardState | null>(cached ? ("off" in cached ? { off: true, list: [] } : "error" in cached ? { error: cached.error, list: [] } : { list: cached.list }) : null);
  // when the card began waiting for the local generator (null: not waiting), and the ask counter
  const startedAt = useRef<number | null>(null);
  const seq = useRef(0);
  const [model, setModel] = useState<string | null>(null);
  const [credits, setCredits] = useState<number | null>(cache.balance ?? null);
  const [prompt, setPrompt] = useState("");
  const [jobs, setJobs] = useState<CloudJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<{ text: string; short: boolean } | null>(null);
  /** The launch (runKey) whose answer was «unknown»: its job may exist. */
  const [unsure, setUnsure] = useState<string | null>(null);
  const [local, setLocal] = useState<string[] | null>(cache.local);
  const [ownerLocal, setOwnerLocal] = useState<boolean>(cache.ownerLocal === true);
  const poll = useRef<number>(0);

  const loadBalance = useCallback(async (force = false) => {
    if (!force && cache.balance !== undefined) return setCredits(cache.balance);
    const b = await call("cloud.balance", {});
    cache.balance = b && !b.error ? creditsOf(b.result) : null;
    if (b && !b.error && localOf(b.result)) cache.local = localOf(b.result);
    setCredits(cache.balance);
    setLocal(cache.local);
  }, []);

  const load = useCallback(
    async (k: Kind, force = false) => {
      let entry = force ? undefined : cache.models.get(k);
      if (!entry) {
        let r = await call("cloud.models", { kind: k });
        let code = r?.error ? codeOf(r.error) : null;
        const refused = () => code === "cloud_starting" || code === "cloud_unavailable";
        // the owner's local generator starting or failed, Gargona's gateway out of reach, or no cloud at all:
        // never the raw text. Ready (or remote) by now: the models are asked once more at once; refused again,
        // the card says the cloud is not available, with «Ещё раз».
        let g: GatewayState | null = null;
        for (let pass = 0; pass < 2 && refused(); pass++) {
          g = await gatewayStateOf(r!.error!);
          if (!("ready" in g) || pass === 1) break;
          r = await call("cloud.models", { kind: k });
          code = r?.error ? codeOf(r.error) : null;
          g = null;
        }
        if (g) {
          if ("starting" in g) {
            startedAt.current ??= Date.now();
            setStateCard({ starting: ++seq.current, list: [] });
            return;
          }
          startedAt.current = null;
          if ("down" in g) {
            setStateCard({ down: g.down, list: [] });
            return;
          }
          if ("unavailable" in g || "ready" in g) {
            setStateCard({ unavailable: true, list: [] });
            return;
          }
          entry = { off: true };
        } else if (r?.error) entry = !code && unknownMethod(r.error) ? { off: true } : { error: r.error };
        else {
          startedAt.current = null;
          entry = { list: modelsOf(r?.result).filter((m) => !m.kind || m.kind === k) };
          const near = localOf(r?.result);
          if (near) cache.local = near;
          setLocal(cache.local);
        }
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

  // The owner's local mode (cloud.status ownerLocal): «Любая модель fal» is offered only then. Asked once a
  // session, when the card can generate at all.
  const ready = !!state && !state.off && !state.starting && !state.down && !state.unavailable;
  useEffect(() => {
    if (!ready || cache.ownerLocal !== undefined) return;
    let gone = false;
    void call("cloud.status", {}).then((s) => {
      if (gone) return;
      cache.ownerLocal = !!s && !s.error && s.result?.ownerLocal === true;
      setOwnerLocal(cache.ownerLocal);
    });
    return () => {
      gone = true;
    };
  }, [ready]);

  // The local generator starting: one ask every 3 s (cloud.status), nothing animated. Ready (or anything but
  // starting): the models are asked again; still starting after 3 minutes: the card stops waiting and says so.
  const waiting = state?.starting ?? 0;
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    const timer = window.setTimeout(async () => {
      const s = await call("cloud.status", {});
      if (gone) return;
      const st = s && !s.error ? s.result?.state : null;
      if (st === "starting") {
        if (Date.now() - (startedAt.current ?? Date.now()) > START_CAP_MS) {
          startedAt.current = null;
          setStateCard({ down: "timeout", list: [] });
        } else setStateCard({ starting: ++seq.current, list: [] });
        return;
      }
      void load(kind, true);
    }, RETRY_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [waiting, kind, load]);

  /** «Ещё раз» after a failed start: cloud.status {retry: true} starts the local generator again, then the card waits as before. */
  const retryLocal = async () => {
    startedAt.current = Date.now();
    setStateCard({ starting: ++seq.current, list: [] });
    const s = await call("cloud.status", { retry: true });
    if (!s || s.error || s.result?.state !== "starting") void load(kind, true);
  };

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
  if (state.starting)
    return (
      <section className="ch" data-cloud-head="" data-available="starting" aria-busy="true">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <p className="ch-local" role="status" data-cloud-local-state="starting">
          {t("local.starting")}
        </p>
        <p className="ch-hint">{t("local.startingHint")}</p>
      </section>
    );
  if (state.down)
    return (
      <section className="ch" data-cloud-head="" data-available="down">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <p className="ch-warn" role="alert" data-cloud-local-state="failed" data-cloud-local-reason={state.down}>
          {t("local.down", { reason: reasonText(state.down, t) })}
        </p>
        <Button size="s" variant="primary" icon="refresh" onClick={() => void retryLocal()} data-cloud-local-retry="">
          {t("local.retry")}
        </Button>
      </section>
    );
  if (state.unavailable)
    return (
      <section className="ch" data-cloud-head="" data-available="unavailable">
        <h4 className="ch-title">
          <Icon name="globe" size={14} /> {t("title")}
        </h4>
        <p className="ch-warn" role="alert" data-cloud-error="gateway">
          {t("error.gateway")}
        </p>
        <Button size="s" variant="primary" icon="refresh" onClick={() => void load(kind, true)} data-cloud-retry="">
          {t("local.retry")}
        </Button>
      </section>
    );

  const models = state.list;
  const m = models.find((x) => x.id === model);
  const nameOf = (id: string) => {
    const x = models.find((y) => y.id === id);
    return x?.label || x?.name || id;
  };
  // a model the gateway cannot serve here runs only as its named substitute, at the substitute's price
  const sub = subOf(m);
  const cost = sub ? sub.credits : m?.available === false ? undefined : m?.price?.credits;
  const priced = typeof cost === "number" && Number.isFinite(cost);
  const short = priced && credits !== null && credits < cost!;
  // the launch this input would be: after an «unknown» answer the same launch is not offered again by itself
  const runKey = JSON.stringify([kind, m?.id ?? null, sub?.model ?? null, prompt.trim()]);
  const run = async () => {
    if (!m || !priced || !prompt.trim() || busy || unsure === runKey) return;
    setBusy(true);
    setRunError(null);
    setUnsure(null);
    try {
      // maxCredits: the price on the button is the ceiling — a changed price stops the job (price_changed)
      const r = await call("cloud.generate", { kind, model: m.id, prompt: prompt.trim(), maxCredits: cost, ...(sub ? { allowSubstitute: sub.model } : {}) });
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
      } else if (unconfirmed(r.result)) {
        // the job may exist (its answer was lost): say so, ask for the balance, and keep the button off for this
        // same launch — running it again is a deliberate change of the prompt or the model (13 №400)
        setUnsure(runKey);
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
      {local && (
        <p className="ch-local" role="status" data-cloud-local={local.join(",") || "any"}>
          {local.length ? t("local", { providers: local.join(", ") }) : t("local.any")}
        </p>
      )}
      {/* a select, not a segmented row: the card lives in a 320 px island */}
      <Select label={t("prompt")} value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: t(`kind.${k}` as "kind.image") }))} />
      {state.error ? (
        <p className="ch-warn" role="alert" data-cloud-error="models">
          {t("error.models", { reason: errorText(state.error, t).replace(/\.$/, "") })}
        </p>
      ) : models.length ? (
        <Select
          label={t("model")}
          value={model}
          onChange={setModel}
          options={models.map((x) => {
            const s = subOf(x);
            const name = x.label || x.name || x.id;
            const label = s ? t("sub.option", { name, sub: nameOf(s.model) }) : x.available === false ? t("model.off", { name }) : `${name} · ${priceText(x, t) || t("price.unknown")}`;
            return { value: x.id, label, disabled: x.available === false && !s };
          })}
        />
      ) : (
        <p className="ch-hint">{t("noModels")}</p>
      )}
      {m && sub && (
        <p className="ch-warn" role="status" data-cloud-sub={sub.model}>
          {t("sub.text", { model: m.label || m.name || m.id, sub: nameOf(sub.model), credits: sub.credits })}
        </p>
      )}
      {m && !sub && (
        <p className="ch-price" data-cloud-price={priced ? "" : "unknown"}>
          {priced ? priceText(m, t) : t("price.unknown.long")}
        </p>
      )}
      <textarea className="g-input ch-prompt" rows={2} value={prompt} placeholder={t("prompt.ph")} aria-label={t("prompt")} onChange={(e) => setPrompt(e.target.value)} />
      {(short || runError?.short) && (
        <p className="ch-warn" role="status" data-cloud-short="">
          {short ? t("need", { n: cost! }) : codeOf(runError!.text) === "insufficient_credits" && priced ? t("need", { n: cost! }) : errorText(runError!.text, t)} · {t("topup")}
        </p>
      )}
      {runError && !runError.short && (
        <p className="ch-warn" role="alert" data-cloud-error="run">
          {t("error.runWith", { reason: errorText(runError.text, t).replace(/\.$/, "") })}
        </p>
      )}
      {unsure && (
        <p className="ch-warn" role="alert" data-cloud-unknown="">
          {t("run.unknown")}
        </p>
      )}
      {/* no price, no start button at all (13 №340): the price line above says why */}
      {m && priced && (
        <Button size="s" variant="primary" icon="wand" loading={busy} disabled={!prompt.trim() || busy || short || unsure === runKey} onClick={() => void run()} data-cloud-run="" data-cloud-run-sub={sub?.model}>
          {sub ? t("run.sub", { sub: nameOf(sub.model), credits: cost! }) : t("run", { credits: cost! })}
        </Button>
      )}
      {ownerLocal && (
        <FalAny
          kind={kind}
          onJob={(j, label) => {
            setJobs((js) => [{ status: "queued" as JobStatus, ...j, label }, ...js].slice(0, 6));
            void loadBalance(true);
          }}
          onUnknown={() => void loadBalance(true)}
        />
      )}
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
                  {t("cancel.error", { reason: errorText(j.cancelError, t).replace(/\.$/, "") })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
