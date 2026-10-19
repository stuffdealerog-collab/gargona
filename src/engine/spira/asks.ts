// The Спира's questions to the person (sprint 5a; 13 №379–№382; note 15 §8 rule 6, §15), engine side:
//
//   event   spira.ask      {askId, runId, spira, spiraId?, spiraName?, node, nodeLabel?, kind, model?, head?, credits, text, by, expiresAt}
//   event   spira.askDone  {askId, outcome: "yes" | "no" | "timeout" | "cancelled"}
//   command spira.approve  {askId, yes}   the person's click in Gargona's window (commands.ts: source "ui" only)
//
// One question per paid instance (kind "spend"), one per head step at every run (kind "head": the executor
// asks it before the step's first instance, note 15 §15, and tells the app it did), and the questions
// spira-main brings through the handle: files from outside the project ("import"). No answer in
// ASK_TIMEOUT_MS is a no; at most MAX_ASKS wait at once, and one more is a no at once (no question shown,
// so a run cannot pile up dialogs). Every askId takes one answer: a double click counts once, an answer
// after the timeout finds nothing. A yes covers what it was asked for (`credits`, the instance's upper
// bound at that moment): the executor journals it and asks again when the bound grows (executor.ts).
import crypto from "node:crypto";
import { safeText } from "./kit";
import type { SpiraRunBy } from "./types";

/** How long a question waits for the person: no answer is a no (the run waits). */
export const ASK_TIMEOUT_MS = 120_000;
/** Questions waiting at once; one more is refused at once. */
export const MAX_ASKS = 6;

export type SpiraAskKind = "spend" | "import" | "head";
export type SpiraAskOutcome = "yes" | "no" | "timeout" | "cancelled";

export interface SpiraAskRequest {
  askId: string;
  runId: string;
  /** The Спира: its file id when the run came from one, else its name. */
  spira: string;
  spiraId?: string;
  /** The Спира's name and the Узел's label, in the person's language (what the card shows). */
  spiraName?: string;
  nodeLabel?: string;
  node: string;
  kind: SpiraAskKind;
  model?: string;
  /** The head a "head" question names (its server name). */
  head?: string;
  /** What the yes covers at most (0: a question without money, import or head). */
  credits: number;
  /** The price in the gateway's words («оптом  · у нас N кр.»), one line. */
  priceLine?: string;
  text: string;
  by: SpiraRunBy;
  /** ms since the epoch: no answer by then is a no. */
  expiresAt: number;
}

export interface SpiraAsks {
  /** Ask the person; false for a no, a timeout, a cancel, or when MAX_ASKS already wait. */
  ask(q: Omit<SpiraAskRequest, "askId" | "expiresAt">): Promise<boolean>;
  /** The person's answer: ok false when the question is gone (answered, timed out, cancelled). */
  answer(askId: unknown, yes: unknown): { ok: boolean; askId: string; outcome?: SpiraAskOutcome; expired?: boolean };
  /** Close a run's open questions as "cancelled" («Стоп всё», another project). */
  cancelRun(runId: string): number;
  waiting(runId?: string): SpiraAskRequest[];
  /** Close every open question as "cancelled". */
  close(): void;
}

export function spiraAsks(emit: (event: string, data: unknown) => void, o: { timeoutMs?: number; now?: () => number } = {}): SpiraAsks {
  const timeoutMs = typeof o.timeoutMs === "number" && o.timeoutMs > 0 ? o.timeoutMs : ASK_TIMEOUT_MS;
  const now = o.now ?? Date.now;
  const open = new Map<string, { req: SpiraAskRequest; done: (outcome: SpiraAskOutcome) => void }>();
  const say = (event: string, data: unknown) => {
    try {
      emit(event, data);
    } catch {}
  };

  return {
    ask(q) {
      if (open.size >= MAX_ASKS) return Promise.resolve(false);
      const askId = `ask_${crypto.randomBytes(8).toString("hex")}`;
      // the last stop before the window: every text is cleaned here (spira-main's questions come through the
      // handle too) — no bidi marks or control characters; one line each, the question's own line breaks kept
      const line = (v: unknown, max: number) => safeText(typeof v === "string" ? v : v === undefined || v === null ? "" : String(v), max);
      const spiraId = line(q.spiraId, 64);
      const spiraName = line(q.spiraName, 120);
      const nodeLabel = line(q.nodeLabel, 120);
      const model = typeof q.model === "string" ? line(q.model, 120) : "";
      const head = typeof q.head === "string" ? line(q.head, 120) : "";
      const priceLine = typeof q.priceLine === "string" ? line(q.priceLine, 200) : "";
      const client = typeof q.by?.client === "string" ? line(q.by.client, 64) : "";
      const source = q.by?.source === "ui" || q.by?.source === "claude" ? q.by.source : "system";
      const req: SpiraAskRequest = {
        askId,
        runId: line(q.runId, 120),
        spira: line(q.spira, 120),
        ...(spiraId ? { spiraId } : {}),
        ...(spiraName ? { spiraName } : {}),
        ...(nodeLabel ? { nodeLabel } : {}),
        node: line(q.node, 64),
        kind: q.kind === "import" || q.kind === "head" ? q.kind : "spend",
        ...(model ? { model } : {}),
        ...(head ? { head } : {}),
        credits: typeof q.credits === "number" && Number.isFinite(q.credits) && q.credits > 0 ? q.credits : 0,
        ...(priceLine && q.kind !== "import" && q.kind !== "head" ? { priceLine } : {}),
        text: safeText(typeof q.text === "string" ? q.text : String(q.text ?? ""), 600, false),
        by: { source, ...(client ? { client } : {}) },
        expiresAt: now() + timeoutMs,
      };
      return new Promise<boolean>((resolve) => {
        // not unref'd: an open question keeps the process alive until it is answered, times out or close() runs
        const timer = setTimeout(() => done("timeout"), timeoutMs);
        const done = (outcome: SpiraAskOutcome) => {
          if (!open.has(askId)) return;
          clearTimeout(timer);
          open.delete(askId);
          say("spira.askDone", { askId, outcome });
          resolve(outcome === "yes");
        };
        open.set(askId, { req, done });
        say("spira.ask", { ...req, by: { ...req.by } });
      });
    },
    answer(askId, yes) {
      const id = typeof askId === "string" ? askId : "";
      const w = open.get(id);
      if (!w) return { ok: false, askId: id, expired: true };
      const outcome: SpiraAskOutcome = yes === true ? "yes" : "no";
      w.done(outcome);
      return { ok: true, askId: id, outcome };
    },
    cancelRun(runId) {
      let n = 0;
      for (const w of [...open.values()])
        if (w.req.runId === runId) {
          w.done("cancelled");
          n++;
        }
      return n;
    },
    waiting(runId) {
      return [...open.values()].filter((w) => runId === undefined || w.req.runId === runId).map((w) => ({ ...w.req, by: { ...w.req.by } }));
    },
    close() {
      for (const w of [...open.values()]) w.done("cancelled");
    },
  };
}
