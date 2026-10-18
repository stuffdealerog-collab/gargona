// The Cloud head's client in the desktop (E6.2; note 03 «Голова «Облако» в приложении»): the editor's
// cloud.* methods that the head's panel (CloudHead.tsx) and the MCP tools (src/mcp/cloud-tools.ts) call,
// against Gargona's gateway (gateway/src/http/app.ts: GET /v1/models[/:id], GET /v1/balance, POST
// /v1/jobs, GET /v1/jobs/:id, POST /v1/jobs/:id/cancel). The service-side rules are cloud/brain's
// cloud-head.ts, taken along as src/main/cloud-vendor/ (scripts/sync-cloud-client.mjs).
//
//   cloud.models   {kind?}            the gateway's model views with the price line «оптом $X · у нас N кр.»
//   cloud.balance  {}                 credits by bucket, `total` = what can be spent now
//   cloud.generate {kind, model, …,   checks, then the quote (GET /v1/models/:id), then POST /v1/jobs;
//     allowSubstitute?, maxCredits?}  allowSubstitute: the substitute the gateway offers for an unavailable
//                                     model (its own price), maxCredits: the price the caller showed (a ceiling),
//                                     idempotencyKey: a Spira instance's own key (gargona-spira-<40 hex> only)
//   cloud.job      {jobId, waitSec?}  polls; a succeeded job is downloaded and imported with its passport
//   cloud.cancel   {jobId}            the gateway's cancel (the reserve comes back)
//
// Money rules (decisions 13 №239, №286–№293, №340):
//   - nothing starts without the price: cloud.generate asks the gateway for the model's quote first and
//     refuses (no_quote) when it gets none — no job, nothing reserved;
//   - a generation an outside client asks for (Claude Desktop, Claude Code over the bridge) waits for the
//     creator's yes (cloud-confirm.ts: the cloud.confirm event, cloud.confirmAnswer from the window, 120 s);
//     no, or no answer: not_confirmed, no job. The cloud brain's calls carry its own money rule instead;
//   - cloud.generate fails ONLY when no job was created, and then its message starts with a
//     CLOUD_NOT_STARTED code (the cloud brain's app client gives a task's allowance back only for those);
//     once POST /v1/jobs may have created a job it answers with the job (or status "unknown"), never an error
//     (also when the retry then finds no endpoint, a 401, another gateway, or a not-started refusal);
//   - the price that runs is never above what the caller showed (maxCredits) or the creator's yes agreed to
//     (price_changed, no job); POST /v1/jobs carries it as maxCredits for the gateway's own check;
//   - a job lives on the gateway that made it: its retry, polls, cancel and file go there only, and only a
//     local gateway's job has its loopback origin trusted (never the current endpoint's flag);
//   - media fields must be the project's own (cloud-inputs.ts); the gateway takes no media yet, so such a
//     call is refused with the «not yet» text (unsupported_inputs) until it has an upload endpoint.
// A finished file is fetched by cloud-download.ts (public https only, every redirect checked, the size
// capped while it streams; the owner's local gateway's exact origin is the one exception) and imported
// through media.import {paths, cloudJob} as the app (source "system"): only the app brings a cloudJob
// (provenance.ts cloudJobRefusal refuses it from Claude).
// The gateway's 401 (a revoked or expired licence token): one refreshToken() and one retry, then an error.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Engine } from "../engine/engine";
import { assetDir } from "../engine/studio";
import { CLOUD_KINDS } from "./cloud-vendor/policy.js";
import { CLOUD_NOT_STARTED, CLOUD_PARAM_LIMITS, cloudText, importPlan, jobParams, priceLine, unsupportedInputs, type CloudJob, type CloudJobParams } from "./cloud-vendor/cloud-head.js";
import { CloudDownloadError, downloadCloudFile, shownUrl, type CloudDownloadOptions } from "./cloud-download";
import { checkCloudMedia, cloudMediaFields } from "./cloud-inputs";
import { cloudConfirmFor } from "./cloud-confirm";

/** Where the gateway is and the licence token for it; null: no cloud now (no gateway in this build, not signed in). */
export interface CloudEndpoint {
  url: string;
  token: string;
  /** The owner's local gateway the app started (its outputs come from its own loopback origin). */
  local: boolean;
}

/** One gateway (no token): a job lives on the gateway that made it (its ledger, its files, its Idempotency-Keys). */
export interface CloudGatewayRef {
  url: string;
  local: boolean;
}

export interface CloudOptions {
  endpoint: () => Promise<CloudEndpoint | null>;
  /**
   * The endpoint (with a fresh token) of the gateway a job was made on, or null when it is not there now.
   * Default: endpoint(), used only while it is that same gateway (otherwise the job's calls are refused
   * with gateway_changed and nothing is sent elsewhere: no poll on the wrong gateway, no token to it).
   */
  endpointFor?: (gateway: CloudGatewayRef) => Promise<CloudEndpoint | null>;
  /** Called once after a 401: get a fresh licence token (endpoint() returns it afterwards). */
  refreshToken: () => Promise<unknown>;
  /** The creator's interface language (ru, uz, en) for the texts the creator sees. */
  lang?: string | (() => string | undefined);
  /** Tests: the fetch for gateway calls, the clock, the pause between polls, download limits. */
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: number;
  download?: Pick<CloudDownloadOptions, "timeoutMs" | "idleMs" | "maxRedirects">;
  /** Tests: how long an outside client's generation waits for the creator's yes (default 120 s, cloud-confirm.ts). */
  confirmTimeoutMs?: number;
}

/** A refusal or failure of a gateway call: `code` is the gateway's (or the app's) error code. */
export class CloudGatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: any;
  /** A call without an answer: whether the request may have reached the gateway (false: the connection was refused). */
  sent?: boolean;
  /** The gateway the call went to (a POST's retry goes to the same one). */
  at?: CloudGatewayRef;
  constructor(status: number, code: string, message: string, body: any = null) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/** What the app asked for a job: kept for its passport and placement (the job view does not echo it). */
interface JobFacts {
  kind: string;
  tool: string;
  params: CloudJobParams;
  inputs: string[];
  name?: string;
  start?: number;
  trackId?: string;
  /** The gateway that made the job: its polls, cancel and file go there (and its origin is trusted only if local). */
  gateway?: CloudGatewayRef;
}

const gatewayRef = (ep: CloudGatewayRef): CloudGatewayRef => ({ url: ep.url.replace(/\/+$/, ""), local: ep.local === true });
const sameGateway = (a: CloudGatewayRef, b: CloudGatewayRef) => a.local === b.local && a.url.replace(/\/+$/, "") === b.url.replace(/\/+$/, "");

const FINAL = new Set(["succeeded", "failed", "refunded", "canceled"]);
/** The Idempotency-Key a caller may bring to cloud.generate: a Spira instance's (src/engine/spira/keys.ts). */
const SPIRA_KEY = /^gargona-spira-[a-f0-9]{40}$/;
/** The handle of each engine's cloud.* methods (cloud-brain.ts asks prices through it). */
const handles = new WeakMap<Engine, CloudHandle>();
const MAX_FACTS = 500;

const str = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const jobIdOf = (v: unknown): string => {
  const id = typeof v === "string" ? v.trim() : "";
  if (!id || id.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(id)) throw new Error("invalid_params: jobId must be the id cloud_generate returned");
  return id;
};
const nameSlug = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 40);

/**
 * Registers the cloud.* methods on the editor. Returns null when they exist already (or the engine has
 * no command registry); otherwise a handle for the other cloud modules (the gateway call with the 401
 * rule, the jobs it started).
 */
export function registerCloud(engine: Engine, o: CloudOptions) {
  if (typeof engine.registerCommand !== "function" || engine.listCommands().includes("cloud.generate")) return null;
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = o.requestTimeoutMs ?? 30_000;
  const lang = () => (typeof o.lang === "function" ? o.lang() : o.lang);
  const facts = new Map<string, JobFacts>();
  const imports = new Map<string, Promise<ImportOutcome>>();
  // The creator's yes for generations an outside client asks for (Claude Desktop, Claude Code).
  const confirm = cloudConfirmFor(engine, { lang, timeoutMs: o.confirmTimeoutMs, now });

  const remember = (id: string, f: JobFacts) => {
    facts.set(id, f);
    while (facts.size > MAX_FACTS) facts.delete(facts.keys().next().value as string);
  };

  /**
   * The endpoint for a call: the current one, or (`at`) the gateway a job was made on and only that one.
   * No endpoint (or a resolver that fails): `cloud_unavailable`; another gateway in use now: `gateway_changed`.
   */
  async function endpointOf(at?: CloudGatewayRef): Promise<CloudEndpoint> {
    let ep: CloudEndpoint | null;
    try {
      ep = at && o.endpointFor ? await o.endpointFor(at) : await o.endpoint();
    } catch (e: any) {
      throw new CloudGatewayError(0, "cloud_unavailable", String(e?.message || e).replace(/^cloud_unavailable:\s*/, "").slice(0, 300));
    }
    if (!ep) throw new CloudGatewayError(0, "cloud_unavailable", "Gargona Cloud is not available: this build has no cloud gateway, or you are not signed in.");
    if (at && !sameGateway(ep, at))
      throw new CloudGatewayError(0, "gateway_changed", `this job was made on ${at.local ? "your local gateway" : "Gargona's gateway"}, which is not the one in use now. Ask again when it is back (nothing was sent elsewhere).`);
    return ep;
  }

  /**
   * One gateway call. 401: refreshToken() once and the same call again (a POST keeps its
   * Idempotency-Key), then `unauthorized`. No endpoint: `cloud_unavailable`. A call that never got an
   * answer throws code "network" or "timeout" with `sent` saying whether the request may have arrived.
   * `at`: only that gateway (a job's own, a POST's retry), else gateway_changed. The answer says which
   * endpoint served it.
   */
  async function api(method: "GET" | "POST", pathname: string, opts: { body?: unknown; idempotencyKey?: string; timeoutMs?: number; at?: CloudGatewayRef } = {}): Promise<{ status: number; body: any; ep: CloudEndpoint }> {
    for (let attempt = 0; ; attempt++) {
      const ep = await endpointOf(opts.at);
      const headers: Record<string, string> = { authorization: `Bearer ${ep.token}`, accept: "application/json" };
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
      let res: Response;
      try {
        res = await doFetch(`${ep.url.replace(/\/+$/, "")}${pathname}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(opts.timeoutMs ?? timeoutMs) });
      } catch (e: any) {
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        const refused = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(`${e?.cause?.code || ""} ${e?.code || ""} ${e?.message || ""}`);
        const err = new CloudGatewayError(0, timeout ? "timeout" : "network", `the gateway did not answer ${method} ${pathname.split("?")[0]} (${timeout ? "timeout" : e?.cause?.code || e?.message || e})`);
        err.sent = !refused;
        err.at = gatewayRef(ep);
        throw err;
      }
      const text = await res.text().catch(() => "");
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (res.status === 401) {
        if (attempt === 0) {
          try {
            await o.refreshToken();
          } catch {
            /* the second answer says it */
          }
          continue;
        }
        const reason = typeof body?.reason === "string" ? ` (${body.reason})` : "";
        const err = new CloudGatewayError(401, "unauthorized", `the gateway refused the licence token${reason}. Sign in again in Gargona.`, body);
        err.at = gatewayRef(ep);
        throw err;
      }
      return { status: res.status, body, ep };
    }
  }

  /** The answer of a call that must succeed, or its error. */
  const need = (r: { status: number; body: any }) => {
    if (r.status >= 200 && r.status < 300) return r.body;
    const code = typeof r.body?.error === "string" && /^[a-z_]+$/.test(r.body.error) ? r.body.error : `http_${r.status}`;
    const msg = typeof r.body?.message === "string" && r.body.message !== code ? r.body.message.slice(0, 400) : `the gateway answered ${r.status}`;
    throw new CloudGatewayError(r.status, code, msg, r.body);
  };

  const isJob = (b: any): b is CloudJob => !!b && typeof b === "object" && typeof b.id === "string" && typeof b.status === "string";

  /** A model view as the panel and Claude get it: the gateway's fields, the id, and the price line. */
  function modelOut(m: any) {
    const credits = typeof m.credits === "number" && Number.isFinite(m.credits) ? m.credits : null;
    const line = credits === null ? null : priceLine({ credits, wholesaleUsd: m.wholesaleUsd ?? null, analogueApiUsd: m.analogueApiUsd ?? null, ourUsd: m.ourUsd }, lang());
    const reason = m.available === false ? str(m.reasons?.[0]?.reason, 300) || (m.substitute?.model ? `served as ${m.substitute.model} for your region` : "not available for you now") : undefined;
    return {
      ...m,
      id: m.model,
      label: m.title || m.model,
      price: credits === null ? null : { credits, usd: m.ourUsd, ...(typeof m.wholesaleUsd === "number" ? { wholesaleUsd: m.wholesaleUsd } : {}), text: line },
      priceLine: line,
      ...(reason ? { reason } : {}),
    };
  }

  /** The job as callers get it: the gateway's view (no signed address), the id under jobId, the money facts. */
  function jobOut(job: CloudJob) {
    const refunded = job.status === "refunded" || (!!job.refundReason && job.status !== "succeeded");
    return {
      ...job,
      jobId: job.id,
      ...(job.output ? { output: { ...job.output, url: shownUrl(job.output.url) } } : {}),
      ...(refunded ? { refunded: true, refundedCredits: job.priceCredits, text: cloudText("refunded", lang()) } : {}),
      ...(job.cancelRequested ? { mayBeBilled: true } : {}),
    };
  }

  /**
   * The quote of one model (GET /v1/models/:id); anything but a priced answer refuses the generation.
   * `unavailableOk`: an unavailable model's quote too (its substitute is priced next), else no_route.
   */
  async function quoteOf(model: string | undefined, kind: string, unavailableOk = false) {
    let m: any;
    try {
      if (model) m = need(await api("GET", `/v1/models/${encodeURIComponent(model)}`));
      else {
        const all = need(await api("GET", "/v1/models"));
        const list = (Array.isArray(all?.models) ? all.models : []).filter((x: any) => x?.kind === kind && x?.available !== false);
        if (list.length !== 1) throw new Error(`invalid_params: name the model (cloud_models lists ${list.length || "no"} ${kind} models for you) so the price is known before it runs`);
        m = list[0];
      }
    } catch (e: any) {
      if (e instanceof CloudGatewayError && CLOUD_NOT_STARTED.includes(e.code)) throw new Error(e.message);
      if (!(e instanceof CloudGatewayError)) throw e;
      throw new Error(`no_quote: the price of ${model || `a ${kind} model`} could not be fetched (${e.message}), so nothing was started. Try again.`);
    }
    if (!m || typeof m !== "object" || typeof m.model !== "string" || typeof m.credits !== "number" || !Number.isFinite(m.credits) || m.credits < 0)
      throw new Error(`no_quote: the gateway gave no price for ${model || kind}, so nothing was started.`);
    if (m.kind !== kind) throw new Error(`kind_mismatch: ${m.model} makes ${m.kind || "something else"}, not ${kind}. Pick a ${kind} model from cloud_models.`);
    if (m.available === false && !unavailableOk) {
      const sub = m.substitute && typeof m.substitute.model === "string" ? `; ${m.substitute.model} can be served instead (${m.substitute.credits} cr.: pass allowSubstitute "${m.substitute.model}")` : "";
      throw new Error(`no_route: ${m.title || m.model} is not available for you now${sub}. Pick an available model from cloud_models.`);
    }
    return m;
  }

  /** What a generation runs and what it costs. */
  interface Priced {
    /** The quote the price line comes from (the substitute's when it serves). */
    view: any;
    /** The model POST /v1/jobs names. */
    model: string;
    /** The substitute the creator accepted (POST /v1/jobs allowSubstitute), when it serves. */
    allowSubstitute?: string;
    credits: number;
  }

  /**
   * The price of what will run: the model's quote, or — with allowSubstitute, which must be the very
   * substitute the gateway offers for the unavailable model (note 23 §2.5) — the substitute's own quote
   * (it must make the same kind). A model that is available again serves itself (the gateway prefers
   * it), only when it costs no more than the substitute the creator agreed to; otherwise price_changed.
   */
  async function priceOf(model: string | undefined, kind: string, sub: string | undefined): Promise<Priced> {
    if (!sub) {
      const m = await quoteOf(model, kind);
      return { view: m, model: m.model, credits: m.credits };
    }
    if (!model) throw new Error("invalid_params: allowSubstitute needs the model it stands in for (model)");
    const m = await quoteOf(model, kind, true);
    if (m.available === false) {
      const offered = m.substitute && typeof m.substitute.model === "string" ? m.substitute.model : null;
      if (offered !== sub)
        throw new Error(`no_route: ${m.title || m.model} is not available for you now, and ${sub} is not the substitute offered for it${offered ? ` (that is ${offered})` : ""}. Pick an available model from cloud_models.`);
      const s = await quoteOf(sub, kind);
      return { view: s, model: m.model, allowSubstitute: s.model, credits: s.credits };
    }
    const s = await quoteOf(sub, kind, true);
    if (m.credits > s.credits) throw priceChanged(m.model, m.credits, s.credits);
    return { view: m, model: m.model, credits: m.credits };
  }

  /** The optional ceiling a caller sends (the price it showed): a number of credits ≥ 0, or nothing. */
  const ceilingOf = (v: unknown): number | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error("invalid_params: maxCredits is the most the generation may cost, in credits (a number ≥ 0)");
    return v;
  };
  const priceChanged = (model: string, credits: number, agreed: number) => new Error(`price_changed: ${cloudText("priceChanged", lang(), { model, credits, agreed })}`);

  // ------------------------------------------------------------------ import of a finished job

  type ImportOutcome = { media: any; warnings?: string[] } | { problem: string; text: string };

  /** `ep`: the endpoint the job's view came from (its own gateway): only a local one's origin is trusted. */
  async function importJob(job: CloudJob, ep: CloudEndpoint): Promise<ImportOutcome> {
    const have = engine.project.media.find((m) => m.gen?.head === "cloud" && m.gen?.job === job.id);
    if (have) return { media: have };
    const running = imports.get(job.id);
    if (running) return running;
    const p = doImport(job, ep).finally(() => imports.delete(job.id));
    imports.set(job.id, p);
    return p;
  }

  async function doImport(job: CloudJob, ep: CloudEndpoint): Promise<ImportOutcome> {
    const trustedOrigin = ep.local ? new URL(ep.url).origin : null;
    const f = facts.get(job.id);
    const kind = f?.kind || "";
    const request = { tool: f?.tool || "cloud.generate", params: f?.params || { prompt: "" }, inputs: f?.inputs || [] };
    const plan = importPlan(job, { by: "system", request, now: now(), ...(kind ? { kind } : {}), trustedOrigin });
    if ("problem" in plan) return { problem: plan.problem, text: plan.problem === "unsafe_url" ? cloudText("unsafe", lang()) : `the job's file cannot be imported (${plan.problem})` };
    const dir = assetDir(engine, plan.folder);
    const file = path.join(dir, f?.name ? `${nameSlug(f.name) || "cloud"}-${plan.fileName}` : plan.fileName);
    let got;
    try {
      got = await downloadCloudFile(plan.url, file, {
        maxBytes: plan.maxBytes,
        trustedOrigin,
        ...(trustedOrigin ? { trustedHeaders: { authorization: `Bearer ${ep.token}` } } : {}),
        expectedMime: job.output?.mime,
        ...(o.download || {}),
      });
    } catch (e: any) {
      const code = e instanceof CloudDownloadError ? e.code : "network";
      return { problem: code, text: code === "unsafe_url" ? `${cloudText("unsafe", lang())} (${e.message})` : `the job's file could not be downloaded (${e.message}). Ask cloud_job again to retry.` };
    }
    // The passport keeps where the file came from without the signed query (a credential).
    const cloudJob = { ...job, output: job.output ? { ...job.output, url: shownUrl(got.url) } : job.output };
    const rp = request.params;
    const gen: Record<string, unknown> = {
      tool: request.tool,
      origin: kind === "voice" ? "tts" : "generated",
      ...(rp.prompt ? { prompt: rp.prompt } : {}),
      ...(rp.negativePrompt ? { negativePrompt: rp.negativePrompt } : {}),
      ...(rp.seed !== undefined ? { seed: rp.seed } : {}),
      params: { ...(rp.durationSec !== undefined ? { durationSec: rp.durationSec } : {}), ...(rp.aspectRatio ? { aspectRatio: rp.aspectRatio } : {}), ...(rp.textInPrompt ? { textInPrompt: true } : {}) },
      ...(request.inputs.length ? { inputs: request.inputs } : {}),
    };
    let media: any;
    try {
      const r = await engine.dispatch("media.import", { paths: [got.file], cloudJob, gen, report: true }, { source: "system", client: "cloud" });
      media = r?.added?.[0];
      if (!media) throw new Error((r?.skipped || []).join("; ") || "nothing was imported");
    } catch (e: any) {
      try {
        if (!engine.project.media.some((m) => m.path === got.file)) fs.rmSync(got.file, { force: true });
      } catch {
        /* kept */
      }
      return { problem: "import_failed", text: `the job's file did not import (${String(e?.message || e).slice(0, 300)})` };
    }
    const warnings: string[] = [];
    if (f && typeof f.start === "number" && Number.isFinite(f.start)) {
      try {
        await engine.dispatch("timeline.addClip", { mediaId: media.id, start: Math.max(0, f.start), ...(f.trackId ? { trackId: f.trackId } : {}) }, { source: "system", client: "cloud" });
      } catch (e: any) {
        warnings.push(`imported, but not placed on the timeline: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    return { media, ...(warnings.length ? { warnings } : {}) };
  }

  /** What cloud.job answers for a job the gateway (`ep`, the job's own) reported. */
  async function settle(job: CloudJob, ep: CloudEndpoint) {
    const out = jobOut(job);
    if (job.status !== "succeeded") return out;
    const check = (job as any).check;
    if (check && check.intoProject === false) {
      if (check.status === "pending" || check.status === "running")
        return { ...out, status: "running", gatewayStatus: "succeeded", checking: true, note: "The file is being checked; it goes into the project when the check accepts it." };
      if (typeof check.regeneratedAs === "string" && facts.has(job.id) && !facts.has(check.regeneratedAs)) remember(check.regeneratedAs, facts.get(job.id)!);
      return {
        ...out,
        status: "failed",
        gatewayStatus: "succeeded",
        keptOut: true,
        note: `The check keeps this file out of the project${check.reason ? ` (${String(check.reason).slice(0, 200)})` : ""}.${check.regeneratedAs ? ` It is being made again as job ${check.regeneratedAs}.` : ""}`,
        ...(check.regeneratedAs ? { regeneratedAs: check.regeneratedAs } : {}),
      };
    }
    const r = await importJob(job, ep);
    if ("problem" in r) return { ...out, imported: false, importProblem: r.problem, error: r.text };
    const m = r.media;
    return { ...out, imported: true, mediaId: m.id, media: { id: m.id, name: m.name }, passport: m.gen, ...(r.warnings ? { warnings: r.warnings } : {}) };
  }

  const pendingCheck = (j: CloudJob) => j.status === "succeeded" && (j as any).check?.intoProject === false && ((j as any).check?.status === "pending" || (j as any).check?.status === "running");

  /** A job the app started is asked on its own gateway; another job id on the current one. */
  const atOf = (id: string): { at?: CloudGatewayRef } => {
    const at = facts.get(id)?.gateway;
    return at ? { at } : {};
  };

  async function getJob(id: string): Promise<{ job: CloudJob; ep: CloudEndpoint }> {
    const r = await api("GET", `/v1/jobs/${encodeURIComponent(id)}`, atOf(id));
    const b = need(r);
    if (!isJob(b)) throw new Error(`the gateway's answer for job ${id} is not a job`);
    return { job: b, ep: r.ep };
  }

  // ------------------------------------------------------------------ the methods

  engine.registerCommand("cloud.models", {
    mutates: false,
    handler: async (q) => {
      const kind = str(q?.kind, 16);
      if (kind && !/^[a-z0-9]+$/.test(kind)) throw new Error("invalid_params: kind is image, video, voice, music or sfx");
      const all = need(await api("GET", "/v1/models"));
      const models = (Array.isArray(all?.models) ? all.models : []).filter((m: any) => m && typeof m.model === "string" && (!kind || m.kind === kind)).map(modelOut);
      return { closed: all?.closed === true, creditUsd: all?.creditUsd ?? null, ...(kind ? { kind } : {}), models, ...(models.length ? {} : { note: cloudText("noModels", lang()) }) };
    },
    summary: (q, r) => `Cloud models${q?.kind ? ` (${q.kind})` : ""}: ${r?.models?.length ?? 0}`,
  });

  engine.registerCommand("cloud.balance", {
    mutates: false,
    handler: async () => {
      const b = need(await api("GET", "/v1/balance"));
      return { ...b, total: typeof b?.available === "number" ? b.available : null };
    },
    summary: (_q, r) => `Cloud balance: ${r?.total ?? "?"} cr.`,
  });

  engine.registerCommand("cloud.generate", {
    mutates: false,
    handler: async (q, ctx) => {
      const kind = str(q?.kind, 16) || "";
      if (!(CLOUD_KINDS as readonly string[]).includes(kind)) throw new Error(`invalid_params: kind must be one of ${CLOUD_KINDS.join(", ")}`);
      // 1. what the call sends, before anything reaches the network
      const media = checkCloudMedia(engine, q);
      if (!media.ok) throw new Error(media.refusal);
      const unsupported = unsupportedInputs(q || {});
      if (unsupported.length) {
        const mediaFields = new Set(cloudMediaFields(q).map((f) => f.field.replace(/[[.].*$/, "")));
        const isMedia = unsupported.some((k) => mediaFields.has(k) || k === "chain" || k === "keyframes" || k === "control_masks");
        throw new Error(`unsupported_inputs: ${isMedia ? cloudText("mediaInputs", lang()) : `Gargona Cloud cannot take these settings yet: leave them out and the model's defaults apply.`} (${unsupported.join(", ")})`);
      }
      const params = jobParams(q || {});
      if (!params.prompt) throw new Error(`invalid_params: ${kind === "voice" ? "text" : "prompt"} is empty`);
      if (params.prompt.length > CLOUD_PARAM_LIMITS.promptChars) throw new Error(`invalid_params: the prompt is longer than ${CLOUD_PARAM_LIMITS.promptChars} characters`);
      if (params.negativePrompt && params.negativePrompt.length > CLOUD_PARAM_LIMITS.negativePromptChars) throw new Error(`invalid_params: negative is longer than ${CLOUD_PARAM_LIMITS.negativePromptChars} characters`);
      if (params.durationSec !== undefined && !(params.durationSec > 0 && params.durationSec <= CLOUD_PARAM_LIMITS.maxDurationSec)) throw new Error(`invalid_params: duration is 0–${CLOUD_PARAM_LIMITS.maxDurationSec} s`);
      if (params.aspectRatio && !(CLOUD_PARAM_LIMITS.aspectRatios as readonly string[]).includes(params.aspectRatio)) throw new Error(`invalid_params: aspect is one of ${CLOUD_PARAM_LIMITS.aspectRatios.join(", ")}`);
      // A caller's own Idempotency-Key: only a Spira instance's shape. Anything else is refused rather than
      // replaced — a caller counting on its key would otherwise make a second job on its resend.
      if (q?.idempotencyKey !== undefined && q?.idempotencyKey !== null && !(typeof q.idempotencyKey === "string" && SPIRA_KEY.test(q.idempotencyKey)))
        throw new Error("invalid_params: idempotencyKey is a Spira instance's key (gargona-spira-<40 hex>); leave it out and Gargona makes one");
      // 2. the price before launch: no quote, no job. allowSubstitute: the substitute the gateway offered
      //    for an unavailable model, at its own price; maxCredits: the price the caller showed, a ceiling.
      const sub = str(q?.allowSubstitute, 120);
      const ceiling = ceilingOf(q?.maxCredits);
      let price = await priceOf(str(q?.model, 120), kind, sub);
      const lineOf = (p: Priced) => priceLine({ credits: p.credits, wholesaleUsd: p.view.wholesaleUsd ?? null, analogueApiUsd: p.view.analogueApiUsd ?? null, ourUsd: p.view.ourUsd }, lang());
      const runs = (p: Priced) => p.allowSubstitute || p.model;
      if (ceiling !== undefined && price.credits > ceiling) throw priceChanged(runs(price), price.credits, ceiling);
      let line = lineOf(price);
      // 3. who pays says yes: an outside client's generation waits for the creator (cloud-confirm.ts); no
      //    or no answer refuses it here, before any job. After a yes that took a while, the price once more.
      const said = await confirm.gate(ctx, { kind, model: runs(price), named: price.model, credits: price.credits, priceLine: line });
      if (said.asked) {
        const again = await priceOf(price.model, kind, sub);
        if (again.credits > price.credits) throw priceChanged(runs(again), again.credits, price.credits);
        price = again;
        line = lineOf(price);
      }
      // 4. the job: the same Idempotency-Key on every try, so a retry never makes a second one. maxCredits:
      //    the price checked here, so a gateway that knows it refuses a dearer job before its reserve.
      //    A Spira instance brings its own key (spira/keys.ts), so its resend after a crash finds the same job.
      const key = typeof q?.idempotencyKey === "string" ? q.idempotencyKey : `gargona-${crypto.randomUUID()}`;
      const body = { model: price.model, params, ...(price.allowSubstitute ? { allowSubstitute: price.allowSubstitute } : {}), maxCredits: price.credits };
      let last = "";
      // whether a request may have reached a gateway (then a job may exist, and nothing after it is a refusal)
      let reached = false;
      // the first try's gateway: the retry goes there and nowhere else (the Idempotency-Key lives there)
      let at: CloudGatewayRef | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        let r: { status: number; body: any; ep: CloudEndpoint };
        try {
          r = await api("POST", "/v1/jobs", { body, idempotencyKey: key, timeoutMs: Math.max(timeoutMs, 60_000), ...(at ? { at } : {}) });
        } catch (e: any) {
          if (e instanceof CloudGatewayError && e.at) at ??= e.at;
          if (!(e instanceof CloudGatewayError)) {
            if (!reached) throw e;
            last = String(e?.message || e).slice(0, 300);
            break;
          }
          if (e.code === "unauthorized" || e.code === "cloud_unavailable" || e.code === "gateway_changed") {
            // Before any request may have arrived: no job anywhere, a not-started refusal. After one may
            // have (a timeout once it was sent), a job may exist: the «unknown» answer below, never an error,
            // so the cloud brain's allowance keeps these credits counted (cloud-head.ts CLOUD_NOT_STARTED).
            if (!reached) throw new Error(e.code === "gateway_changed" ? `cloud_unavailable: ${e.message.replace(/^gateway_changed:\s*/, "")}` : e.message);
            last = e.message;
            break;
          }
          if (e.sent !== false) reached = true;
          last = e.message;
          if (attempt === 0) await sleep(1000);
          continue;
        }
        at ??= gatewayRef(r.ep);
        const earlier = reached;
        reached = true;
        if (isJob(r.body)) {
          const job = r.body;
          remember(job.id, {
            kind,
            tool: `cloud_generate_${kind}`,
            params,
            inputs: [],
            ...(str(q?.name, 120) ? { name: str(q.name, 120) } : {}),
            ...(typeof q?.start === "number" && Number.isFinite(q.start) ? { start: q.start } : {}),
            ...(str(q?.trackId, 64) ? { trackId: str(q.trackId, 64) } : {}),
            gateway: gatewayRef(r.ep),
          });
          return { ...jobOut(job), kind, credits: price.credits, priceLine: line, ...(price.allowSubstitute ? { substituteFor: price.model } : {}) };
        }
        const code = typeof r.body?.error === "string" ? r.body.error : "";
        if (CLOUD_NOT_STARTED.includes(code) && !earlier) {
          if (code === "insufficient_credits") throw new Error(`insufficient_credits: ${cloudText("insufficient", lang(), { credits: price.credits })}`);
          const msg = typeof r.body?.message === "string" && r.body.message !== code ? r.body.message.slice(0, 400) : `the gateway refused the job (${r.status})`;
          throw new Error(`${code}: ${msg}`);
        }
        // A refusal after an earlier try may have made the job (its answer was lost) proves nothing: unknown.
        last = `${code || `HTTP ${r.status}`}${typeof r.body?.message === "string" ? `: ${r.body.message.slice(0, 200)}` : ""}`;
        if (code === "idempotency_conflict" || earlier) break;
        if (attempt === 0) await sleep(1000);
      }
      if (!reached) throw new Error(`cloud_unavailable: the gateway cannot be reached (${last})`);
      // The job may exist: never an error here (its credits stay counted), and nothing to poll by id.
      return { jobId: null, status: "unknown", kind, model: runs(price), credits: price.credits, priceLine: line, idempotencyKey: key, error: `The gateway did not confirm the job (${last}). It may still run: check the balance before trying again.` };
    },
    summary: (q, r) => `Cloud ${q?.kind || "generation"}${q?.model ? ` with ${q.model}` : ""}: ${r?.jobId ? `job ${r.jobId} (${r.credits} cr.)` : r?.status || "?"}`,
  });

  engine.registerCommand("cloud.job", {
    mutates: false,
    handler: async (q) => {
      const id = jobIdOf(q?.jobId);
      const waitMs = Math.max(0, Math.min(CLOUD_PARAM_LIMITS.maxWaitSec, Number(q?.waitSec) || 0)) * 1000;
      const until = now() + waitMs;
      let got = await getJob(id);
      while ((!FINAL.has(got.job.status) || pendingCheck(got.job)) && now() < until) {
        await sleep(Math.min(2000, Math.max(50, until - now())));
        got = await getJob(id);
      }
      return settle(got.job, got.ep);
    },
    summary: (q, r) => `Cloud job ${q?.jobId}: ${r?.status || "?"}${r?.mediaId ? ` → ${r.mediaId}` : ""}`,
  });

  engine.registerCommand("cloud.cancel", {
    mutates: false,
    handler: async (q) => {
      const id = jobIdOf(q?.jobId);
      const b = need(await api("POST", `/v1/jobs/${encodeURIComponent(id)}/cancel`, atOf(id)));
      if (!isJob(b)) throw new Error(`the gateway's answer for job ${id} is not a job`);
      return jobOut(b);
    },
    summary: (q, r) => `Cloud job ${q?.jobId} cancel: ${r?.status || "?"}`,
  });

  const handle = {
    /** The gateway call with the 401 rule (other cloud modules reuse it). */
    api,
    /** What the app asked for each job it started (passport and placement facts). */
    facts: facts as ReadonlyMap<string, JobFacts>,
    /** The creator's yes for outside clients and the cloud brain (cloud-confirm.ts). */
    confirm,
  };
  handles.set(engine, handle);
  return handle;
}

/** The cloud.* methods' handle of this engine (null: registerCloud did not run, no cloud in this build). */
export function cloudHandleOf(engine: Engine): CloudHandle | null {
  return handles.get(engine) ?? null;
}

export type CloudHandle = NonNullable<ReturnType<typeof registerCloud>>;
