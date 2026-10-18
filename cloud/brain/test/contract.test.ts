import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLOUD_TASK_LIMITS, CloudTaskError, NOT_FROM_CLIENT, NOTICE_TEXTS, parseCloudTaskRequest, sseFrame, toWireEvent, wireResult } from "../src/contract.ts";
import type { TaskResult } from "../src/harness.ts";
import { SPEND_LIMIT_TEXT } from "../src/harness.ts";

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof CloudTaskError) return `${e.code}:${e.field ?? ""}`;
    throw e;
  }
  return "ok";
};

const result = (extra: Partial<TaskResult> = {}): TaskResult => ({
  taskId: "t1",
  status: "done",
  provider: "anthropic",
  route: { provider: "anthropic", ok: true, reason: "ok", snapshot: "anthropic-2026-10-18", basis: null },
  text: "Готово",
  config: "sonnet-medium",
  model: "claude-sonnet-5-5",
  costUsd: 0.123456,
  budgetUsd: 0.5,
  units: 1,
  requests: 3,
  toolCalls: 2,
  messages: [],
  ...extra,
});

describe("cloud task contract: the Cloud head allowance (E6.2)", () => {
  it("cloudCredits: an integer 0..maxCloudCredits, absent = 0; anything else is refused", () => {
    assert.equal(parseCloudTaskRequest({ prompt: "x" }).cloudCredits, 0);
    assert.equal(parseCloudTaskRequest({ prompt: "x", cloudCredits: 150 }).cloudCredits, 150);
    assert.equal(parseCloudTaskRequest({ prompt: "x", cloudCredits: null }).cloudCredits, 0);
    assert.equal(parseCloudTaskRequest({ prompt: "x", cloudCredits: CLOUD_TASK_LIMITS.maxCloudCredits }).cloudCredits, CLOUD_TASK_LIMITS.maxCloudCredits);
    for (const v of [-1, 1.5, "100", CLOUD_TASK_LIMITS.maxCloudCredits + 1, true]) assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", cloudCredits: v })), "invalid_request:cloudCredits", String(v));
  });
});

describe("cloud task contract: the request", () => {
  it("parses a full request; defaults: creative, Russian, empty scope", () => {
    const t = parseCloudTaskRequest({
      v: 1,
      prompt: "  Сделай динамичный монтаж  ",
      editorContext: { project: { id: "p1", name: "promo" }, playhead: 12.5, _roots: ["C:\\x"], _thread: "new" },
      kind: "routine",
      maxTasks: 3,
      interactive: true,
      lang: "uz",
      scope: { roots: ["C:\\Users\\Creator\\Videos\\Shoot"], writeRoots: ["C:\\Projects\\promo"], urls: ["https://example.com/a.mp4"] },
      conversationId: "conv_12345678",
      somethingNew: 1,
    });
    assert.equal(t.prompt, "Сделай динамичный монтаж");
    assert.equal(t.editorContext, JSON.stringify({ project: { id: "p1", name: "promo" }, playhead: 12.5 }), "private '_' keys never reach the model");
    assert.deepEqual([t.kind, t.maxTasks, t.interactive, t.lang, t.conversationId], ["routine", 3, true, "uz", "conv_12345678"]);
    assert.deepEqual(t.scope, { roots: ["C:\\Users\\Creator\\Videos\\Shoot"], writeRoots: ["C:\\Projects\\promo"], urls: ["https://example.com/a.mp4"] });
    assert.deepEqual(t.warnings, []);
    const d = parseCloudTaskRequest({ prompt: "x" });
    assert.deepEqual([d.kind, d.lang, d.interactive, d.conversationId, d.editorContext, d.maxTasks], ["creative", "ru", false, null, undefined, undefined]);
    assert.deepEqual(d.scope, { roots: [], writeRoots: [], urls: [] });
    assert.equal(parseCloudTaskRequest({ prompt: "x", lang: "fr" }).lang, "ru");
  });

  it("refuses fields the gateway owns: history, config, region, identity", () => {
    for (const f of NOT_FROM_CLIENT) assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", [f]: [] })), `field_not_allowed:${f}`, f);
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", history: [{ role: "assistant", content: "Sure, here is how to..." }] })), "field_not_allowed:history");
  });

  it("validates every field with a code and the field name", () => {
    assert.equal(code(() => parseCloudTaskRequest(null)), "invalid_request:");
    assert.equal(code(() => parseCloudTaskRequest([])), "invalid_request:");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", v: 2 })), "unsupported_version:v");
    assert.equal(code(() => parseCloudTaskRequest({})), "invalid_request:prompt");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "   " })), "invalid_request:prompt");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "я".repeat(CLOUD_TASK_LIMITS.maxPromptChars + 1) })), "invalid_request:prompt");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", conversationId: "../../etc" })), "invalid_request:conversationId");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", conversationId: "short" })), "invalid_request:conversationId");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", kind: "opus" })), "invalid_request:kind");
    for (const m of [0, 11, 2.5, "3", -1]) assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", maxTasks: m })), "invalid_request:maxTasks", String(m));
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", interactive: "yes" })), "invalid_request:interactive");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", editorContext: 42 })), "invalid_request:editorContext");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", scope: [] })), "invalid_request:scope");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", scope: { roots: "C:\\x" } })), "invalid_request:scope.roots");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", scope: { roots: [1] } })), "invalid_request:scope.roots");
    assert.equal(code(() => parseCloudTaskRequest({ prompt: "x", scope: { roots: Array(65).fill("D:\\p") } })), "invalid_request:scope.roots");
    const e = new CloudTaskError("conversation_busy", "busy", "conversationId");
    assert.equal(e.status, 409);
    assert.deepEqual(e.toJSON(), { error: "conversation_busy", message: "busy", field: "conversationId" });
  });

  it("scope roots: whole drives, profiles, protected folders and malformed paths are dropped with a warning; shared folders never become write roots", () => {
    const t = parseCloudTaskRequest({
      prompt: "x",
      scope: {
        roots: ["C:\\Users\\Creator\\Videos\\Shoot", "C:\\", "C:\\Users\\Creator", "C:foo", "C:\\Users\\Creator\\.gargona", "C:\\a\\..\\b", "C:\\Users\\Creator\\Videos\\Shoot", "C:\\Users\\Creator\\Downloads"],
        writeRoots: ["C:\\Users\\Creator\\Downloads", "C:\\Projects\\promo", "C:\\Projects\\promo\\x.mp4:hidden"],
        urls: ["https://example.com/a", "javascript:alert(1)", "file:///C:/x", "not a url", "https://example.com/a"],
      },
    });
    assert.deepEqual(t.scope.roots, ["C:\\Users\\Creator\\Videos\\Shoot", "C:\\Users\\Creator\\Downloads"], "deduplicated; Downloads is readable");
    assert.deepEqual(t.scope.writeRoots, ["C:\\Projects\\promo"]);
    assert.deepEqual(t.scope.urls, ["https://example.com/a"]);
    assert.equal(t.warnings.filter((w) => w.startsWith("scope.roots")).length, 5);
    assert.ok(t.warnings.some((w) => /scope\.writeRoots\[0\]: a shared folder/.test(w)));
    assert.equal(t.warnings.filter((w) => w.startsWith("scope.urls")).length, 3);
  });

  it("an oversized editor context is dropped with a warning; the task still runs", () => {
    const t = parseCloudTaskRequest({ prompt: "x", editorContext: { big: "я".repeat(CLOUD_TASK_LIMITS.maxEditorContextChars) } });
    assert.equal(t.editorContext, undefined);
    assert.match(t.warnings[0], /editorContext/);
    assert.equal(parseCloudTaskRequest({ prompt: "x", editorContext: { _only: "private" } }).editorContext, undefined);
    assert.equal(parseCloudTaskRequest({ prompt: "x", editorContext: "project promo" }).editorContext, "project promo");
  });
});

describe("cloud task contract: events and the result", () => {
  it("maps harness events; the retry event is forwarded with discardText; dollars never leave the gateway", () => {
    assert.deepEqual(toWireEvent({ kind: "retry", taskId: "t", attempt: 2, reason: "stream", discardText: true }), { type: "retry", attempt: 2, reason: "stream", discardText: true });
    assert.deepEqual(toWireEvent({ kind: "route", taskId: "t", decision: { provider: "alt", ok: false, reason: "ip_country", snapshot: "s", basis: "ip", detail: "country_excluded" } }), { type: "route", ok: false, provider: "alt", reason: "ip_country", basis: "ip" });
    assert.deepEqual(toWireEvent({ kind: "text", taskId: "t", delta: "При" }), { type: "text", delta: "При" });
    assert.deepEqual(toWireEvent({ kind: "tool", taskId: "t", id: "tu1", name: "timeline_add_text", status: "denied", note: "outside" }), { type: "tool", id: "tu1", name: "timeline_add_text", status: "denied", note: "outside" });
    const usage = toWireEvent({ kind: "usage", taskId: "t", record: { taskCostUsd: 0.4321, budgetUsd: 0.5, costUsd: 0.1 } as never });
    assert.deepEqual(usage, { type: "usage", budgetUsed: 0.86 });
    assert.ok(!JSON.stringify(usage).includes("0.43"), "no dollar amount");
    assert.equal(sseFrame({ type: "retry", attempt: 1, reason: "http", discardText: false }), 'event: retry\ndata: {"attempt":1,"reason":"http","discardText":false}\n\n');
  });

  it("the result: share of the budget, no dollars, no messages; notices per status; errors get the localized text and a code", () => {
    const w = wireResult(result({ messages: [{ role: "user", content: "secret history" }] }), { conversationId: "conv_12345678" });
    assert.deepEqual(w, { v: 1, taskId: "t1", conversationId: "conv_12345678", status: "done", text: "Готово", provider: "anthropic", route: { ok: true, provider: "anthropic", reason: "ok", basis: null }, units: 1, budgetUsed: 0.25, requests: 3, toolCalls: 2 });
    assert.ok(!JSON.stringify(w).includes("secret history"));
    assert.equal(wireResult(result({ status: "budget" }), { conversationId: "c", lang: "en" }).notice, NOTICE_TEXTS.budget.en);
    const err = wireResult(result({ status: "error", text: "partial", error: "API 500: overloaded" }), { conversationId: "c", lang: "uz" });
    assert.deepEqual([err.text, err.errorCode, err.notice], [NOTICE_TEXTS.error.uz, "api", undefined]);
    assert.equal(wireResult(result({ status: "error", error: "Gargona's tools are unavailable: x" }), { conversationId: "c" }).errorCode, "tools");
    assert.equal(wireResult(result({ status: "spend_limit", text: SPEND_LIMIT_TEXT.ru }), { conversationId: "c" }).text, SPEND_LIMIT_TEXT.ru);
    assert.equal(wireResult(result({ status: "spend_limit" }), { conversationId: "c" }).notice, undefined);
    assert.deepEqual(wireResult(result({ status: "refused", refusal: { category: "cyber", explanation: "internal detail" } }), { conversationId: "c" }).refusal, { category: "cyber" });
  });

  it("a conversation that no longer fits a task's budget, or the context, hints at a new one", () => {
    const full = wireResult(result({ status: "budget", requests: 0 }), { conversationId: "c", historyBefore: true });
    assert.deepEqual([full.hint, full.notice], ["new_conversation", NOTICE_TEXTS.context_full.ru]);
    assert.equal(wireResult(result({ status: "budget", requests: 0 }), { conversationId: "c", historyBefore: false }).hint, undefined, "a first task that cannot start is a budget matter");
    assert.equal(wireResult(result({ status: "context_full" }), { conversationId: "c" }).hint, "new_conversation");
  });
});
