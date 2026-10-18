import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "./helpers.ts";
import { EmailTransport, JsonFileAlertState, MemoryAlertState, MemoryTransport, scheduleDaily, SpendMonitor, TelegramTransport, type Mail, type SpendMonitorOptions } from "../src/alerts.ts";
import type { UsageRecord } from "../src/usage-log.ts";

const T0 = Date.UTC(2026, 10, 2, 10); // 2 November 2026, 10:00 UTC

function monitor(extra: Partial<SpendMonitorOptions> = {}) {
  let now = T0;
  const tg = new MemoryTransport("telegram");
  const mail = new MemoryTransport("email");
  const sleeps: number[] = [];
  const m = new SpendMonitor({
    transports: [tg, mail],
    sources: [
      { id: "anthropic", label: "Anthropic", monthlyCeilingUsd: 500 },
      { id: "fal", label: "fal", dailyLimitUsd: 20 },
    ],
    auditHead: () => "a1b2c3d4",
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });
  return { m, tg, mail, sleeps, set: (t: number) => (now = t), advance: (ms: number) => (now += ms) };
}

const rec = (usd: number, at = T0, extra: Partial<UsageRecord> = {}): UsageRecord =>
  ({ v: 1, at: new Date(at).toISOString(), taskId: "t1", step: "1", route: "creative", config: "sonnet-medium", model: "claude-sonnet-5-5", servedBy: "claude-sonnet-5-5", fallback: false, effort: "medium", stopReason: "end_turn", tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, thinkingTokens: 0, costUsd: usd, taskCostUsd: usd, budgetUsd: 0.5, maxTokens: 1000, durationMs: 1, ...extra }) as UsageRecord;

describe("spend alerts (E22.3, E7.6)", () => {
  it("thresholds of the monthly ceiling alert once each, on both channels, with the audit hash; 80 % is our own limit", async () => {
    const { m, tg, mail } = monitor();
    m.record(rec(200)); // 40 %
    await m.flush();
    assert.equal(tg.sent.length, 0);
    m.record(rec(60)); // 52 %
    await m.flush();
    assert.equal(tg.sent.length, 1);
    assert.equal(tg.sent[0].level, "warning");
    assert.match(tg.sent[0].text, /^\[ВНИМАНИЕ\] Anthropic: 50 % месячного потолка/);
    assert.match(tg.sent[0].text, /Расход за ноябрь 2026: \$260\.00 из \$500\.00 \(52 %\)/);
    assert.match(tg.sent[0].text, /Журнал аудита: a1b2c3d4/);
    assert.match(tg.sent[0].text, /Время: 2026-11-02 10:00 UTC/);
    assert.deepEqual(mail.sent.map((a) => a.text), tg.sent.map((a) => a.text), "the same message on the second channel");
    m.record(rec(10));
    await m.flush();
    assert.equal(tg.sent.length, 1, "no repeat for the same threshold");
    m.record(rec(150)); // 84 %
    await m.flush();
    assert.equal(tg.sent.length, 2);
    assert.equal(tg.sent[1].level, "critical");
    assert.match(tg.sent[1].text, /^\[ТРЕВОГА\] Anthropic: 80 % месячного потолка/);
    assert.match(tg.sent[1].text, /Свой лимит — 80 % потолка уровня API — пройден\. Запросите повышение уровня/);
  });

  it("a jump over several thresholds sends one alert for the highest; a new month starts over", async () => {
    const { m, tg, set } = monitor();
    m.record(rec(490)); // 98 %
    await m.flush();
    assert.equal(tg.sent.length, 1);
    assert.match(tg.sent[0].subject, /95 %/);
    m.record(rec(1));
    await m.flush();
    assert.equal(tg.sent.length, 1, "50 % and 80 % are covered by the 95 % alert");
    const dec = Date.UTC(2026, 11, 1, 1);
    set(dec);
    m.record(rec(260, dec));
    await m.flush();
    assert.equal(tg.sent.length, 2);
    assert.match(tg.sent[1].text, /Расход за декабрь 2026: \$260\.00/);
  });

  it("one channel failing never holds the other back; an alert no channel took is tried again on the next spend", async () => {
    const { m, tg, mail, sleeps } = monitor();
    tg.failNext = 3; // every try of this alert fails on Telegram
    m.record(rec(300));
    await m.flush();
    assert.equal(mail.sent.length, 1, "e-mail delivered");
    assert.equal(tg.sent.length, 0);
    assert.deepEqual(sleeps, [1000, 4000], "three tries with backoff on the failing channel");
    m.record(rec(1));
    await m.flush();
    assert.equal(mail.sent.length, 1, "delivered once is enough");

    const undelivered: string[] = [];
    const b = monitor({ onUndelivered: (a, r) => undelivered.push(`${a.subject}|${r.failed.length}`) });
    b.tg.failNext = 3;
    b.mail.failNext = 3;
    b.m.record(rec(300));
    await b.m.flush();
    assert.deepEqual(undelivered, ["Anthropic: 50 % месячного потолка|2"]);
    b.m.record(rec(1));
    await b.m.flush();
    assert.equal(b.tg.sent.length, 1, "tried again and delivered");
    assert.equal(b.mail.sent.length, 1);
  });

  it("the audit hash is 'недоступен' when it cannot be read; a daily limit alerts once a day", async () => {
    const { m, tg } = monitor({
      auditHead: () => {
        throw new Error("journal locked");
      },
    });
    m.add({ source: "fal", usd: 12, at: T0 });
    m.add({ source: "fal", usd: 9, at: T0 });
    await m.flush();
    assert.equal(tg.sent.length, 1);
    assert.match(tg.sent[0].text, /fal: дневной лимит \$20\.00 пройден/);
    assert.match(tg.sent[0].text, /Журнал аудита: недоступен/);
    m.add({ source: "fal", usd: 5, at: T0 });
    await m.flush();
    assert.equal(tg.sent.length, 1);
    m.add({ source: "fal", usd: 25, at: T0 + 24 * 3600 * 1000 });
    await m.flush();
    assert.equal(tg.sent.length, 2, "the next day alerts again");
  });

  it("the spend limit: a critical alert at most once an hour, and a pause that lifts after the recheck window, at the new month or by hand", async () => {
    const { m, tg, advance, set } = monitor({ limitRecheckMs: 10 * 60_000 });
    assert.equal(m.blocked(), false);
    m.limitReached("anthropic", "429 enforced_spend_limit_reached");
    m.limitReached("anthropic");
    await m.flush();
    assert.equal(tg.sent.length, 1);
    assert.equal(tg.sent[0].level, "critical");
    assert.match(tg.sent[0].text, /Облачный мозг не принимает задачи до 1-го числа/);
    assert.equal(m.blocked(), true);
    advance(9 * 60_000);
    assert.equal(m.blocked(), true);
    advance(2 * 60_000);
    assert.equal(m.blocked(), false, "one task may try again");
    assert.equal(m.blocked(), true, "only one: the others wait for its outcome");
    m.limitReached();
    m.clearLimit();
    assert.equal(m.blocked(), false);
    m.limitReached();
    set(Date.UTC(2026, 11, 1, 0, 1));
    assert.equal(m.blocked(), false, "a new month");
    advance(3600 * 1000);
    m.limitReached();
    await m.flush();
    assert.equal(tg.sent.length, 2, "another hour, another alert");
  });

  it("the probe after the recheck window: a response to a request sent after the pause began lifts it for everyone; an older or failed one does not", () => {
    const { m, advance } = monitor({ limitRecheckMs: 10 * 60_000 });
    let now = T0;
    const step = (ms: number) => {
      advance(ms);
      now += ms;
    };
    m.limitReached("anthropic");
    step(5 * 60_000);
    m.record(rec(0.01, now, { durationMs: 6 * 60_000 })); // a long request that started before the 429
    assert.equal(m.blocked(), true, "an answer to an older request proves nothing");
    step(6 * 60_000);
    assert.equal(m.blocked(), false, "the probe goes");
    assert.equal(m.blocked(), true, "the others wait");
    step(20_000);
    m.record(rec(0, now, { failed: "stream", stopReason: null, durationMs: 20_000 }));
    assert.equal(m.blocked(), true, "a failed attempt is no answer");
    m.record(rec(0.02, now, { durationMs: 20_000 })); // the probe's response
    assert.equal(m.blocked(), false, "the API answered: the pause is over");
    assert.equal(m.blocked(), false);
  });

  it("the daily summary goes out once a day: a second run or a restart with the same state skips it; force sends it again", async () => {
    const state = new MemoryAlertState();
    const a = monitor({ state });
    a.set(Date.UTC(2026, 10, 2, 4));
    const [first, concurrent] = await Promise.all([a.m.sendDailySummary(), a.m.sendDailySummary()]);
    assert.deepEqual(first.delivered, ["telegram"]);
    assert.equal(concurrent.skipped, true, "a second schedule firing at the same time");
    assert.equal((await a.m.sendDailySummary()).skipped, true);
    const b = monitor({ state }); // restart around 04:00
    b.set(Date.UTC(2026, 10, 2, 4, 1));
    assert.equal((await b.m.sendDailySummary()).skipped, true);
    assert.equal(b.tg.sent.length, 0);
    assert.deepEqual((await b.m.sendDailySummary(undefined, { force: true })).delivered, ["telegram"], "by hand");
    assert.deepEqual((await b.m.sendDailySummary("2026-10-31")).delivered, ["telegram"], "another day");
    assert.equal(a.tg.sent.length + b.tg.sent.length, 3);
  });

  it("the daily summary: per source, by model, the costliest tasks, Telegram only by default", async () => {
    const { m, tg, mail, set } = monitor();
    const day = Date.UTC(2026, 10, 1, 15);
    m.replay([
      rec(0.4, day, { taskId: "t_a" }),
      rec(0.3, day, { taskId: "t_b", servedBy: "claude-haiku-5-5" }),
      rec(0.05, day, { taskId: "t_a", failed: "stream" }),
      { source: "fal", usd: 3, at: day },
    ]);
    set(Date.UTC(2026, 10, 2, 4));
    const s = m.summary();
    assert.equal(s.day, "2026-11-01");
    const a = s.sources.find((x) => x.source === "anthropic")!;
    assert.deepEqual([a.requests, a.failed, a.tasks], [3, 1, 2]);
    assert.deepEqual(a.topTasks.map((x) => x.taskId), ["t_a", "t_b"]);
    const r = await m.sendDailySummary();
    assert.deepEqual(r.delivered, ["telegram"]);
    assert.equal(mail.sent.length, 0);
    const text = tg.sent[0].text;
    assert.match(text, /^\[СВОДКА\] Расход за 2026-11-01 \(UTC\)/);
    assert.match(text, /Anthropic: \$0\.75 за день; месяц \$0\.75 из \$500\.00 \(0 %\)\./);
    assert.match(text, /Задач: 2, запросов: 3, неудачных попыток: 1\./);
    assert.match(text, /По моделям: claude-sonnet-5-5 \$0\.45; claude-haiku-5-5 \$0\.30\./);
    assert.match(text, /Дорогие задачи: t_a \$0\.45; t_b \$0\.30\./);
    assert.match(text, /fal: \$3\.00 за день; месяц \$3\.00 \(потолок не задан\)\./);
    assert.match(text, /Журнал аудита: a1b2c3d4/);
    assert.equal(tg.sent[0].level, "summary");
  });

  it("after a restart: totals replayed from the usage log alert only for what was never delivered (JSON state file)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-alerts-"));
    try {
      const file = path.join(dir, "state.json");
      const a = monitor({ state: new JsonFileAlertState(file, { now: () => T0 }) });
      a.m.record(rec(260));
      await a.m.flush();
      assert.equal(a.tg.sent.length, 1);
      // Restart: the same log replayed, the same state file.
      const b = monitor({ state: new JsonFileAlertState(file, { now: () => T0 }) });
      b.m.replay([rec(260), rec(150)]);
      b.m.check();
      await b.m.flush();
      assert.equal(b.tg.sent.length, 1, "only the 80 % alert, which was never sent");
      assert.match(b.tg.sent[0].subject, /80 %/);
      assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).keys["spend:anthropic:2026-11:80"]);
      fs.writeFileSync(file, "not json");
      assert.equal(new JsonFileAlertState(file).has("x"), false, "an unreadable file starts empty");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores unusable spends; the memory state remembers delivered keys", () => {
    const { m } = monitor();
    m.add({ source: "anthropic", usd: Number.NaN });
    m.add({ source: "anthropic", usd: -5 });
    assert.equal(m.totals("anthropic").monthUsd, 0);
    const s = new MemoryAlertState();
    s.add("k");
    assert.equal(s.has("k"), true);
  });
});

describe("alert transports", () => {
  it("Telegram: plain-text sendMessage through the injected fetch; the token never appears in an error", async () => {
    const token = "123456:ABC-secret_token";
    const seen: Array<{ url: string; body: any }> = [];
    const ok = new TelegramTransport({
      botToken: token,
      chatId: -1001,
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });
    await ok.send({ key: "k", level: "critical", subject: "s", text: "x".repeat(5000), at: T0 });
    assert.equal(seen[0].url, `https://api.telegram.org/bot${token}/sendMessage`);
    assert.equal(seen[0].body.chat_id, -1001);
    assert.equal(seen[0].body.text.length, 4096, "cut to Telegram's limit");
    assert.equal(seen[0].body.parse_mode, undefined, "no markup");
    assert.equal(seen[0].body.disable_notification, false, "critical alerts ring");
    const failing = (impl: () => Promise<Response>) => new TelegramTransport({ botToken: token, chatId: 1, fetch: impl as unknown as typeof fetch });
    await assert.rejects(
      failing(async () => {
        throw new Error(`connect ECONNREFUSED https://api.telegram.org/bot${token}/sendMessage`);
      }).send({ key: "k", level: "info", subject: "s", text: "t", at: T0 }),
      (e: unknown) => e instanceof Error && !e.message.includes(token) && e.message.includes("<token>"),
    );
    await assert.rejects(failing(async () => new Response("{}", { status: 401 })).send({ key: "k", level: "info", subject: "s", text: "t", at: T0 }), /telegram: HTTP 401/);
    await assert.rejects(failing(async () => new Response(JSON.stringify({ ok: false, description: `Bad token ${token}` }), { status: 200 })).send({ key: "k", level: "info", subject: "s", text: "t", at: T0 }), (e: unknown) => e instanceof Error && !e.message.includes(token));
    assert.throws(() => new TelegramTransport({ botToken: "nope", chatId: 1 }), /botToken/);
  });

  it("e-mail: through any Mailer, a one-line subject with the prefix", async () => {
    const sent: Mail[] = [];
    const t = new EmailTransport({ mailer: { send: async (m) => void sent.push(m) }, to: "alerts@example.org", from: "gateway@example.com" });
    await t.send({ key: "k", level: "critical", subject: "Anthropic: 80 %\r\nBcc: someone@evil.example", text: "body", at: T0 });
    assert.deepEqual(sent[0], { to: "alerts@example.org", from: "gateway@example.com", subject: "[Gargona] Anthropic: 80 % Bcc: someone@evil.example", text: "body" });
    assert.throws(() => new EmailTransport({ mailer: { send: async () => {} }, to: "not an address", from: "a@b.c" }), /e-mail addresses/);
  });

  it("scheduleDaily: the next 04:00 UTC, then every day; stop cancels", () => {
    let now = Date.UTC(2026, 10, 2, 10);
    const timers: Array<{ cb: () => void; ms: number }> = [];
    let runs = 0;
    const stop = scheduleDaily(() => void runs++, { now: () => now, setTimer: (cb, ms) => timers.push({ cb, ms }), clearTimer: () => {} });
    assert.equal(timers[0].ms, 18 * 3600 * 1000, "10:00 -> next day 04:00");
    now += timers[0].ms;
    timers[0].cb();
    assert.equal(runs, 1);
    assert.equal(timers[1].ms, 24 * 3600 * 1000);
    stop();
    timers[1].cb();
    assert.equal(runs, 1, "stopped");
  });
});
