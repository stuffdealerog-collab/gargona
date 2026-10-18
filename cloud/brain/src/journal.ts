// E7.3: the run journal and its consistency check.
//
// A run's journal is what the harness reported while it ran (route, usage per request, tool events)
// plus its result. After any ending, a safe-step stop and a budget stop included, it must be
// consistent, so the gateway can settle money from it and the app can continue the conversation:
//   - the usage records add up to the result's cost, and the cost stays inside the budget;
//   - every tool that started running ended (done, error, denied or skipped);
//   - the history the result hands back is valid: every tool_use has a tool_result in the very next
//     user turn, and nothing answers a call that was never made;
//   - a safe-step stop sent no request and started no tool after the stop was asked for.
import type { BrainEvent, TaskResult } from "./harness.ts";
import type { BetaMessageParam } from "./types.ts";

export type JournalEntry =
  | { kind: "route"; ok: boolean }
  | { kind: "request"; step: string; costUsd: number; taskCostUsd: number }
  | { kind: "tool"; id: string; name: string; status: string }
  | { kind: "safe_stop" }
  | { kind: "result"; status: string; costUsd: number; budgetUsd: number; requests: number; safeStop: boolean };

export class RunJournal {
  readonly entries: JournalEntry[] = [];
  result: TaskResult | null = null;

  /** Pass as (or call from) CloudBrainOptions.onEvent. */
  readonly onEvent = (e: BrainEvent): void => {
    if (e.kind === "route") this.entries.push({ kind: "route", ok: e.decision.ok });
    else if (e.kind === "usage") this.entries.push({ kind: "request", step: e.record.step, costUsd: e.record.costUsd, taskCostUsd: e.record.taskCostUsd });
    else if (e.kind === "tool") this.entries.push({ kind: "tool", id: e.id, name: e.name, status: e.status });
  };

  /** The moment the creator asked to stop at a safe step. */
  markSafeStop(): void {
    this.entries.push({ kind: "safe_stop" });
  }

  finish(r: TaskResult): TaskResult {
    this.result = r;
    this.entries.push({ kind: "result", status: r.status, costUsd: r.costUsd, budgetUsd: r.budgetUsd, requests: r.requests, safeStop: !!r.safeStop });
    return r;
  }

  problems(): string[] {
    return journalProblems(this.entries, this.result);
  }
}

const TERMINAL = new Set(["done", "error", "denied", "skipped"]);

export function journalProblems(entries: readonly JournalEntry[], result: TaskResult | null): string[] {
  const p: string[] = [];
  if (!result) return ["no result"];
  if (entries.at(-1)?.kind !== "result") p.push("the result is not the last entry");
  const requests = entries.filter((e): e is Extract<JournalEntry, { kind: "request" }> => e.kind === "request");
  const sum = requests.reduce((s, e) => s + e.costUsd, 0);
  if (Math.abs(sum - result.costUsd) > 1e-5) p.push(`usage adds up to $${sum.toFixed(6)}, the result says $${result.costUsd.toFixed(6)}`);
  const last = requests.at(-1);
  if (last && Math.abs(last.taskCostUsd - result.costUsd) > 1e-5) p.push(`the last usage record's task cost $${last.taskCostUsd} differs from the result's $${result.costUsd}`);
  if (result.budgetUsd > 0 && result.costUsd > result.budgetUsd + 1e-9) p.push(`spent $${result.costUsd} of a $${result.budgetUsd} budget`);
  const open = new Map<string, string>();
  for (const e of entries) {
    if (e.kind !== "tool") continue;
    if (e.status === "running") open.set(e.id, e.name);
    else if (TERMINAL.has(e.status)) open.delete(e.id);
  }
  for (const [id, name] of open) p.push(`tool ${name} (${id}) started and never ended`);
  p.push(...historyProblems(result.messages));
  const stopAt = entries.findIndex((e) => e.kind === "safe_stop");
  if (result.safeStop) {
    if (result.status !== "stopped") p.push(`a safe-step stop ended as "${result.status}"`);
    if (stopAt >= 0) {
      const after = entries.slice(stopAt + 1);
      // The request in flight when the stop was asked may still report its usage; nothing may start after it.
      const later = after.filter((e) => e.kind === "request");
      if (later.length > 1) p.push(`${later.length} requests after the safe-step stop`);
      const started = after.filter((e) => e.kind === "tool" && e.status === "running");
      if (started.length) p.push(`${started.length} tool(s) started after the safe-step stop`);
    }
  }
  return p;
}

/** What makes a history invalid as the next task's `history`. */
export function historyProblems(messages: readonly BetaMessageParam[]): string[] {
  const p: string[] = [];
  messages.forEach((m, i) => {
    if (typeof m.content === "string") return;
    if (m.role === "assistant") {
      const uses = m.content.flatMap((b) => (b.type === "tool_use" ? [(b as { id: string }).id] : []));
      if (!uses.length) return;
      const next = messages[i + 1];
      const answered = new Set(
        next && next.role === "user" && typeof next.content !== "string" ? next.content.flatMap((b) => (b.type === "tool_result" ? [(b as { tool_use_id: string }).tool_use_id] : [])) : [],
      );
      for (const id of uses) if (!answered.has(id)) p.push(`tool_use ${id} (message ${i}) has no tool_result in the next turn`);
    } else {
      const prev = messages[i - 1];
      const asked = new Set(prev && prev.role === "assistant" && typeof prev.content !== "string" ? prev.content.flatMap((b) => (b.type === "tool_use" ? [(b as { id: string }).id] : [])) : []);
      for (const b of m.content) if (b.type === "tool_result" && !asked.has((b as { tool_use_id: string }).tool_use_id)) p.push(`tool_result ${(b as { tool_use_id: string }).tool_use_id} (message ${i}) answers no call`);
    }
  });
  return p;
}
