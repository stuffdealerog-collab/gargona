// The creator's yes before Gargona Cloud spends credits for anyone but the creator's own click (E6.2;
// decisions 13 №239, №286–№293, №340; the fixed interface stream 8's dialog renders):
//
//   event   cloud.confirm        {id, client, kind, model, credits, priceLine, expiresAt, text, left?,
//                                 unit?, units?, unitLine?}   (a per-unit price: «8 с × 12 кр.»)
//   event   cloud.confirmDone    {id, outcome: "yes" | "no" | "timeout"}   (the dialog closes)
//   command cloud.confirmAnswer  {id, yes}   the creator's click in Gargona's window: source "ui" only
//   command cloud.confirms       {}          the questions waiting now (a reloaded window): source "ui" only
//
// Who is asked (gate(): cloud.generate calls it after the quote and before POST /v1/jobs):
//   - the creator's own click (source "ui": the Cloud panel showed the price) and the app itself
//     ("system"): no question;
//   - a generation the creator already said yes to elsewhere in this app (Gargona's Brain card, brain.ts):
//     brain.ts calls approveOnce({client, model, credits}) right after the yes, and the one matching call
//     of that client (same model, price not above) runs without a second question. A name alone grants
//     nothing: a bridge client calling itself "Gargona Brain" without such a ticket is asked like any other;
//   - Gargona's cloud brain (cloud-brain.ts): an in-process call with a context made by trustedContext(),
//     which no bridge client can forge (a WeakMap of context objects, not a name); its money rule (the
//     task's allowance, the creator's yes above it) ran before, and the price may not have grown since
//     (price_changed);
//   - everyone else over the bridge (Claude Desktop, Claude Code, any MCP client, whatever name it
//     gives): the question, CONFIRM_TIMEOUT_MS = 120 s. No, no answer, or too many questions waiting:
//     refused with a CLOUD_NOT_STARTED code (not_confirmed), so no job exists and nothing is reserved.
// A yes covers that one generation. The same question serves the cloud brain's approveSpend (ask()).
import crypto from "node:crypto";
import type { CommandContext, Engine } from "../engine/engine";
import { cloudText } from "./cloud-vendor/cloud-head.js";

/** How long a question waits for the creator: no answer is a no. */
export const CONFIRM_TIMEOUT_MS = 120_000;
/** Questions waiting at once; one more is refused at once (a client cannot pile up dialogs). */
export const MAX_WAITING = 6;
/** How long a yes given elsewhere in the app (approveOnce) waits for its generation. */
export const TICKET_TTL_MS = 60_000;
/** Yeses waiting for their generation at once; the oldest goes first. */
export const MAX_TICKETS = 16;
/** The name the cloud brain's calls carry (activity, the question's «who»). */
export const CLOUD_BRAIN_CLIENT = "Gargona Cloud";

export interface CloudConfirmRequest {
  id: string;
  /** Who asks: the bridge client's name (Claude Desktop, Claude Code…) or Gargona Cloud (the cloud brain). */
  client: string;
  kind: string;
  model: string;
  credits: number;
  /** «оптом $X · у нас N кр.» in the creator's language. */
  priceLine: string;
  /** ms since the epoch: no answer by then is a no. */
  expiresAt: number;
  /** The question in the creator's language. */
  text: string;
  /** The cloud brain's question above a task's allowance: credits left of it. */
  left?: number;
  /** A per-unit price (seconds, minutes, characters, megapixels, images): the unit, how many, and the line «8 с × 12 кр.». */
  unit?: string;
  units?: number;
  unitLine?: string;
}

export type ConfirmOutcome = "yes" | "no" | "timeout" | "busy";

export interface ConfirmQuestion {
  client: string;
  kind: string;
  model: string;
  credits: number;
  priceLine: string;
  /** The question's text (default: confirmAsk in the creator's language). */
  text?: string;
  left?: number;
  unit?: string;
  units?: number;
  unitLine?: string;
}

export interface CloudConfirm {
  /** Ask the creator: the cloud.confirm event, then the answer, or a no after the timeout. */
  ask(q: ConfirmQuestion): Promise<ConfirmOutcome>;
  /**
   * cloud.generate's check after the quote: returns when the generation may start (`asked`: the creator
   * said yes just now, so the caller checks the price once more), else throws an Error whose message
   * starts with not_confirmed or price_changed (CLOUD_NOT_STARTED codes).
   */
  gate(ctx: CommandContext | undefined, q: GateQuestion): Promise<{ asked: boolean; agreed: number | null }>;
  /**
   * The creator said yes to one generation in this app's own UI (Gargona's Brain card, brain.ts): the next
   * cloud.generate of `client` naming `model` at up to `credits` runs without a second question. One use,
   * `ttlMs` (default TICKET_TTL_MS). Only code in this process can give one.
   */
  approveOnce(t: { client: string; model: string; credits: number; ttlMs?: number }): void;
  waiting(): CloudConfirmRequest[];
}

export interface GateQuestion {
  kind: string;
  /** What runs (a substitute's id when it serves). */
  model: string;
  /** The model the call named (what an approveOnce ticket names); default `model`. */
  named?: string;
  credits: number;
  priceLine: string;
  /** The per-unit facts of that price (shown under it; the yes is for `credits`, the job's maxCredits). */
  unit?: string;
  units?: number;
  unitLine?: string;
}

export interface ConfirmOptions {
  lang?: string | (() => string | undefined);
  timeoutMs?: number;
  now?: () => number;
}

const trusted = new WeakMap<object, { maxCredits: number }>();

/**
 * A command context for the cloud brain's own call of cloud.generate (cloud-brain.ts): its money rule
 * already ran, up to `maxCredits` (the price it counted). Only code in this process can make one.
 */
export function trustedContext(maxCredits: number, client = CLOUD_BRAIN_CLIENT): CommandContext {
  const ctx: CommandContext = { source: "claude", client };
  trusted.set(ctx, { maxCredits: Number.isFinite(maxCredits) ? maxCredits : 0 });
  return ctx;
}

const registry = new WeakMap<Engine, CloudConfirm>();

/** The engine's confirm (registered with its commands on first use; later options are ignored). */
export function cloudConfirmFor(engine: Engine, o: ConfirmOptions = {}): CloudConfirm {
  const have = registry.get(engine);
  if (have) return have;
  const made = createConfirm(engine, o);
  registry.set(engine, made);
  return made;
}

function createConfirm(engine: Engine, o: ConfirmOptions): CloudConfirm {
  const now = o.now ?? Date.now;
  const timeoutMs = o.timeoutMs && o.timeoutMs > 0 ? o.timeoutMs : CONFIRM_TIMEOUT_MS;
  const lang = () => (typeof o.lang === "function" ? o.lang() : o.lang);
  const open = new Map<string, { req: CloudConfirmRequest; done: (outcome: ConfirmOutcome) => void }>();

  function ask(q: ConfirmQuestion): Promise<ConfirmOutcome> {
    if (open.size >= MAX_WAITING) return Promise.resolve("busy");
    const id = `cc-${crypto.randomUUID()}`;
    const req: CloudConfirmRequest = {
      id,
      client: String(q.client || "External").slice(0, 64),
      kind: q.kind,
      model: q.model,
      credits: q.credits,
      priceLine: q.priceLine,
      expiresAt: now() + timeoutMs,
      text: q.text || cloudText("confirmAsk", lang(), { client: String(q.client || "External").slice(0, 64), kind: q.kind, model: q.model, price: q.priceLine }),
      ...(typeof q.left === "number" ? { left: q.left } : {}),
      ...(typeof q.unit === "string" && q.unit ? { unit: q.unit.slice(0, 24) } : {}),
      ...(typeof q.units === "number" && Number.isFinite(q.units) ? { units: q.units } : {}),
      ...(typeof q.unitLine === "string" && q.unitLine.trim() ? { unitLine: q.unitLine.trim().slice(0, 200) } : {}),
    };
    return new Promise<ConfirmOutcome>((resolve) => {
      const timer = setTimeout(() => done("timeout"), timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      const done = (outcome: ConfirmOutcome) => {
        if (!open.has(id)) return;
        clearTimeout(timer);
        open.delete(id);
        engine.emit("cloud.confirmDone", { id, outcome });
        resolve(outcome);
      };
      open.set(id, { req, done });
      engine.emit("cloud.confirm", { ...req });
    });
  }

  // Yeses the creator gave in this app's own UI, each for one generation (approveOnce).
  const tickets: { client: string; model: string; credits: number; expiresAt: number }[] = [];

  function approveOnce(t: { client: string; model: string; credits: number; ttlMs?: number }) {
    if (!t || typeof t.client !== "string" || !t.client.trim() || typeof t.model !== "string" || !t.model.trim()) return;
    if (typeof t.credits !== "number" || !Number.isFinite(t.credits) || t.credits < 0) return;
    const ttl = typeof t.ttlMs === "number" && t.ttlMs > 0 ? Math.min(t.ttlMs, CONFIRM_TIMEOUT_MS) : TICKET_TTL_MS;
    tickets.push({ client: t.client.trim(), model: t.model.trim(), credits: t.credits, expiresAt: now() + ttl });
    while (tickets.length > MAX_TICKETS) tickets.shift();
  }

  /** Takes the oldest live ticket of this client for this model at this price or more; null: none. */
  function takeTicket(client: string, model: string, credits: number) {
    const t = now();
    for (let i = tickets.length - 1; i >= 0; i--) if (tickets[i].expiresAt <= t) tickets.splice(i, 1);
    const i = tickets.findIndex((x) => x.client === client && x.model === model && credits <= x.credits);
    return i < 0 ? null : tickets.splice(i, 1)[0];
  }

  async function gate(ctx: CommandContext | undefined, q: GateQuestion) {
    const source = ctx?.source ?? "system";
    if (source !== "claude") return { asked: false, agreed: null };
    const t = ctx ? trusted.get(ctx) : undefined;
    if (t) {
      if (q.credits > t.maxCredits) throw new Error(`price_changed: ${cloudText("priceChanged", lang(), { model: q.model, credits: q.credits, agreed: t.maxCredits })}`);
      return { asked: false, agreed: t.maxCredits };
    }
    const client = typeof ctx?.client === "string" && ctx.client.trim() ? ctx.client.trim() : "External";
    const ticket = takeTicket(client, q.named || q.model, q.credits);
    if (ticket) return { asked: false, agreed: ticket.credits };
    const outcome = await ask({ client, kind: q.kind, model: q.model, credits: q.credits, priceLine: q.priceLine, ...(q.unit ? { unit: q.unit } : {}), ...(q.units !== undefined ? { units: q.units } : {}), ...(q.unitLine ? { unitLine: q.unitLine } : {}) });
    if (outcome === "yes") return { asked: true, agreed: q.credits };
    const text = outcome === "timeout" ? cloudText("confirmTimeout", lang(), { sec: Math.round(timeoutMs / 1000) }) : outcome === "busy" ? cloudText("confirmBusy", lang()) : cloudText("confirmNo", lang());
    throw new Error(`not_confirmed: ${text}`);
  }

  const uiOnly = (method: string, ctx: CommandContext) => {
    if (ctx?.source !== "ui") throw new Error(`${method} is the creator's answer in Gargona's window, not a call for Claude or the bridge.`);
  };

  if (typeof engine.registerCommand === "function" && !engine.listCommands().includes("cloud.confirmAnswer")) {
    engine.registerCommand("cloud.confirmAnswer", {
      mutates: false,
      handler: (q, ctx) => {
        uiOnly("cloud.confirmAnswer", ctx);
        const id = typeof q?.id === "string" ? q.id : "";
        const w = open.get(id);
        if (!w) return { ok: false, id, expired: true };
        const outcome: ConfirmOutcome = q?.yes === true ? "yes" : "no";
        w.done(outcome);
        return { ok: true, id, outcome };
      },
      summary: (q, r) => `Cloud generation ${r?.ok ? (r.outcome === "yes" ? "allowed" : "declined") : "answer came too late"}${q?.id ? ` (${q.id})` : ""}`,
    });
    engine.registerCommand("cloud.confirms", {
      mutates: false,
      handler: (_q, ctx) => {
        uiOnly("cloud.confirms", ctx);
        return { waiting: [...open.values()].map((w) => ({ ...w.req })) };
      },
      summary: (_q, r) => `Cloud questions waiting: ${r?.waiting?.length ?? 0}`,
    });
  }

  return { ask, gate, approveOnce, waiting: () => [...open.values()].map((w) => ({ ...w.req })) };
}
