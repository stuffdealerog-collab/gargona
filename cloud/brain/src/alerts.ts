// E22.3: spend monitoring and alerts (Telegram, and a second channel by email), with a daily summary.
// E7.6: our own limit is 80 % of the Anthropic API tier's monthly ceiling, with an alert; at the
// ceiling the API answers 429 enforced_spend_limit_reached until the 1st and the cloud brain stops
// for everybody, so that one is a critical alert too, and new tasks stop asking the API for a while.
//
// Every message carries the head hash of the audit journal (spec 24 §4: an attacker who rewrites the
// journal cannot also rewrite the copies already sent to two providers). Messages hold sums, model
// names and task ids only: no prompts, no user ids, no IPs.
//
// Delivery: every alert goes to every channel at once, each with a few retries; one channel failing
// never holds the other back. An alert is marked as sent only when at least one channel took it, so a
// threshold whose alert reached nobody is tried again on the next spend. The daily summary goes to
// Telegram only by default (summaryChannels).
//
// Transports are an interface: TelegramTransport (Bot API sendMessage through an injected fetch),
// EmailTransport (over any Mailer, e.g. the site's SMTP sender), MemoryTransport for tests. Nothing
// here reads the environment or holds a token beyond the transport that needs it.
import fs from "node:fs";
import path from "node:path";
import type { UsageRecord, UsageSink } from "./usage-log.ts";

export type AlertLevel = "info" | "warning" | "critical" | "summary";

export interface RenderedAlert {
  /** Deduplication key (also the state key once delivered). */
  key: string;
  level: AlertLevel;
  subject: string;
  /** Plain text, the same for every channel. */
  text: string;
  at: number;
}

export interface AlertTransport {
  /** "telegram", "email", or any name used in summaryChannels. */
  readonly channel: string;
  send(alert: RenderedAlert): Promise<void>;
}

export interface DeliveryReport {
  key: string;
  delivered: string[];
  failed: Array<{ channel: string; error: string }>;
  /** Not sent: already delivered (the daily summary without `force`). */
  skipped?: true;
}

// -----------------------------------------------------------------------------------------------
// Transports

const TELEGRAM_MAX = 4096;

export interface TelegramTransportOptions {
  botToken: string;
  chatId: string | number;
  /** Injected so tests never reach the network (default: global fetch). */
  fetch?: typeof fetch;
  apiBase?: string;
  timeoutMs?: number;
}

/** Telegram Bot API sendMessage, plain text (no parse mode: nothing in a message can turn into markup). */
export class TelegramTransport implements AlertTransport {
  readonly channel = "telegram";
  private readonly o: TelegramTransportOptions;

  constructor(opts: TelegramTransportOptions) {
    if (!opts.botToken || !/^\d+:[A-Za-z0-9_-]+$/.test(opts.botToken)) throw new Error("TelegramTransport: botToken must look like <bot id>:<secret>");
    if (opts.chatId === "" || opts.chatId === undefined || opts.chatId === null) throw new Error("TelegramTransport: chatId is required");
    this.o = opts;
  }

  async send(a: RenderedAlert): Promise<void> {
    const f = this.o.fetch || globalThis.fetch;
    const url = `${this.o.apiBase || "https://api.telegram.org"}/bot${this.o.botToken}/sendMessage`;
    const text = a.text.length > TELEGRAM_MAX ? a.text.slice(0, TELEGRAM_MAX - 1) + "…" : a.text;
    let res: Response;
    try {
      res = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: this.o.chatId, text, disable_web_page_preview: true, disable_notification: a.level === "summary" || a.level === "info" }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
    } catch (e) {
      throw new Error(`telegram: ${this.redact(e instanceof Error ? e.message : String(e))}`);
    }
    if (!res.ok) throw new Error(`telegram: HTTP ${res.status}`);
    const j = (await res.json().catch(() => null)) as { ok?: boolean; description?: unknown } | null;
    if (j && j.ok === false) throw new Error(`telegram: ${this.redact(String(j.description ?? "not ok")).slice(0, 200)}`);
  }

  /** The token is part of the URL: never let it into an error message or a log. */
  private redact(s: string): string {
    return s.split(this.o.botToken).join("<token>");
  }
}

export interface Mail {
  to: string;
  from: string;
  subject: string;
  text: string;
}

/** Whatever sends mail (the site's SMTP sender with an app password that can only send). */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** The second channel: a separate mailbox at another provider (E22.3, spec 24 §4.10). */
export class EmailTransport implements AlertTransport {
  readonly channel = "email";
  private readonly o: { mailer: Mailer; to: string; from: string; subjectPrefix: string };

  constructor(opts: { mailer: Mailer; to: string; from: string; subjectPrefix?: string }) {
    if (!/^[^\s@]+@[^\s@]+$/.test(opts.to) || !/^[^\s@]+@[^\s@]+$/.test(opts.from)) throw new Error("EmailTransport: to and from must be e-mail addresses");
    this.o = { ...opts, subjectPrefix: opts.subjectPrefix ?? "[Gargona]" };
  }

  async send(a: RenderedAlert): Promise<void> {
    // One line: a subject with a line break would let a value inject headers.
    const subject = `${this.o.subjectPrefix} ${a.subject}`.replace(/[\r\n]+/g, " ").slice(0, 200);
    await this.o.mailer.send({ to: this.o.to, from: this.o.from, subject, text: a.text });
  }
}

/** Records what it was asked to send; `failNext` makes the next n sends throw (tests). */
export class MemoryTransport implements AlertTransport {
  readonly channel: string;
  readonly sent: RenderedAlert[] = [];
  failNext = 0;
  constructor(channel = "memory") {
    this.channel = channel;
  }
  async send(a: RenderedAlert): Promise<void> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error(`${this.channel}: simulated failure`);
    }
    this.sent.push(a);
  }
}

// -----------------------------------------------------------------------------------------------
// Which alerts were already delivered

export interface AlertState {
  has(key: string): boolean;
  add(key: string): void;
}

export class MemoryAlertState implements AlertState {
  private readonly keys = new Set<string>();
  has(key: string): boolean {
    return this.keys.has(key);
  }
  add(key: string): void {
    this.keys.add(key);
  }
}

/** Delivered keys in a small JSON file (atomic rename), so a restart does not repeat this month's alerts. */
export class JsonFileAlertState implements AlertState {
  private readonly file: string;
  private readonly now: () => number;
  private keys: Record<string, number> = {};

  constructor(file: string, opts: { now?: () => number } = {}) {
    this.file = file;
    this.now = opts.now || (() => Date.now());
    try {
      const j = JSON.parse(fs.readFileSync(file, "utf8")) as { keys?: Record<string, number> };
      if (j && typeof j.keys === "object" && j.keys) for (const [k, v] of Object.entries(j.keys)) if (typeof v === "number") this.keys[k] = v;
    } catch {
      /* no file yet, or unreadable: start empty (at worst an alert repeats) */
    }
  }

  has(key: string): boolean {
    return key in this.keys;
  }

  add(key: string): void {
    const now = this.now();
    this.keys[key] = now;
    // Keys older than 70 days can never fire again (month and day keys).
    for (const [k, at] of Object.entries(this.keys)) if (now - at > 70 * 24 * 3600 * 1000) delete this.keys[k];
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ keys: this.keys }));
    fs.renameSync(tmp, this.file);
  }
}

// -----------------------------------------------------------------------------------------------
// The monitor

export interface SpendSource {
  /** "anthropic" (the cloud brain's usage records), or a provider id of the gateway. */
  id: string;
  label: string;
  /** The provider's monthly ceiling (Anthropic: the API tier's spend limit); null: no threshold alerts. */
  monthlyCeilingUsd?: number | null;
  /** Shares of the ceiling that alert, once per month each (default 0.5, 0.8, 0.95). */
  thresholds?: readonly number[];
  /** A daily spend that alerts once per day. */
  dailyLimitUsd?: number | null;
}

export interface SpendEvent {
  source: string;
  usd: number;
  at?: number;
  taskId?: string;
  model?: string;
  /** An attempt that failed after it had started (it may have been billed). */
  failed?: boolean;
}

export interface SpendMonitorOptions {
  transports: AlertTransport[];
  sources: SpendSource[];
  /** Head hash of the audit journal, put into every message ("unavailable" when it cannot be read). */
  auditHead?: () => string | null | undefined | Promise<string | null | undefined>;
  state?: AlertState;
  /** Channels of the daily summary (default ["telegram"]). */
  summaryChannels?: readonly string[];
  /** Shown in every message, e.g. "prod" or "staging". */
  label?: string;
  /** Tries per channel (default 3), with 1 s and 4 s between. */
  attempts?: number;
  /** After a spend-limit 429, new tasks skip the API this long before one tries again (default 15 min). */
  limitRecheckMs?: number;
  /** An alert no channel took (default: one line to stderr, without the text). */
  onUndelivered?: (alert: RenderedAlert, report: DeliveryReport) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface SourceTotals {
  source: string;
  dayUsd: number;
  monthUsd: number;
  ceilingUsd: number | null;
  /** monthUsd / ceilingUsd, or null without a ceiling. */
  share: number | null;
}

export interface DaySummary {
  day: string;
  sources: Array<
    SourceTotals & {
      requests: number;
      failed: number;
      tasks: number;
      models: Array<{ model: string; usd: number }>;
      topTasks: Array<{ taskId: string; usd: number }>;
      spendLimitHits: number;
    }
  >;
}

export const DEFAULT_THRESHOLDS: readonly number[] = [0.5, 0.8, 0.95];
/** E7.6: our own limit, as a share of the API tier's ceiling. */
export const OWN_LIMIT_SHARE = 0.8;
const KEEP_DAYS = 62;

interface DayStats {
  usd: number;
  requests: number;
  failed: number;
  models: Map<string, number>;
  tasks: Map<string, number>;
  limitHits: number;
}

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
const usd = (n: number) => `$${n.toFixed(2)}`;
const pct = (n: number) => `${Math.round(n * 100)} %`;
const MONTHS_RU = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const TAG: Record<AlertLevel, string> = { critical: "[ТРЕВОГА]", warning: "[ВНИМАНИЕ]", info: "[ИНФО]", summary: "[СВОДКА]" };

export class SpendMonitor implements UsageSink {
  private readonly o: SpendMonitorOptions;
  private readonly sources = new Map<string, SpendSource>();
  private readonly state: AlertState;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly days = new Map<string, DayStats>();
  private readonly months = new Map<string, number>();
  private readonly inflight = new Set<string>();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly limitAt = new Map<string, number>();

  constructor(opts: SpendMonitorOptions) {
    this.o = opts;
    for (const s of opts.sources) this.sources.set(s.id, s);
    this.state = opts.state || new MemoryAlertState();
    this.now = opts.now || (() => Date.now());
    this.sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /**
   * UsageSink: every request of the cloud brain is Anthropic spend. A response to a request sent after
   * the spend-limit pause began (the probe `blocked` let through) means the API works again: the pause
   * ends for everyone. A request that started before it proves nothing.
   */
  record(rec: UsageRecord): void {
    const at = Date.parse(rec.at);
    this.add({ source: "anthropic", usd: rec.costUsd, at, taskId: rec.taskId, model: rec.servedBy, failed: !!rec.failed });
    const pausedAt = this.limitAt.get("anthropic");
    if (pausedAt !== undefined && !rec.failed && rec.stopReason !== null && Number.isFinite(at) && at - (rec.durationMs || 0) >= pausedAt) this.limitAt.delete("anthropic");
  }

  /** Count a spend and alert on any threshold it crosses. */
  add(e: SpendEvent): void {
    const at = this.count(e);
    if (at !== null) this.checkSource(e.source, at);
  }

  /** Rebuild the totals after a restart (e.g. from the JSONL usage log) without alerting; then `check()`. */
  replay(events: Iterable<SpendEvent | UsageRecord>): void {
    for (const e of events) {
      if ("costUsd" in e) this.count({ source: "anthropic", usd: e.costUsd, at: Date.parse(e.at), taskId: e.taskId, model: e.servedBy, failed: !!e.failed });
      else this.count(e);
    }
  }

  /** Alert on thresholds already crossed whose alert was never delivered (after replay, or after a failed delivery). */
  check(): void {
    const now = this.now();
    for (const id of this.sources.keys()) this.checkSource(id, now);
  }

  totals(source: string, at = this.now()): SourceTotals {
    const s = this.sources.get(source);
    const monthUsd = this.months.get(`${source}|${monthOf(at)}`) ?? 0;
    const ceiling = s?.monthlyCeilingUsd ?? null;
    return { source, dayUsd: this.days.get(`${source}|${dayOf(at)}`)?.usd ?? 0, monthUsd, ceilingUsd: ceiling, share: ceiling ? monthUsd / ceiling : null };
  }

  /**
   * The provider answered with its spend-limit error (Anthropic 429 enforced_spend_limit_reached):
   * a critical alert (at most one an hour) and a pause of new tasks (see `blocked`).
   */
  limitReached(source = "anthropic", detail?: string): void {
    const now = this.now();
    this.limitAt.set(source, now);
    const st = this.dayStats(source, dayOf(now));
    st.limitHits++;
    const s = this.sources.get(source);
    const label = s?.label || source;
    const t = this.totals(source, now);
    const lines = [
      `${label}: поставщик отвечает, что месячный лимит расходов достигнут${detail ? ` (${detail})` : ""}.`,
      source === "anthropic"
        ? "Облачный мозг не принимает задачи до 1-го числа или до повышения уровня API в консоли Anthropic (E7.6). Пользователи получают честное сообщение и путь со своим Claude."
        : "Задачи через этого поставщика встали. Проверьте лимит в его кабинете.",
      `Расход за месяц по нашему журналу: ${usd(t.monthUsd)}${t.ceilingUsd ? ` из ${usd(t.ceilingUsd)}` : ""}.`,
    ];
    const key = `limit:${source}:${new Date(now).toISOString().slice(0, 13)}`;
    if (this.state.has(key) || this.inflight.has(key)) return; // at most one alert an hour
    this.track(this.deliver({ key, level: "critical", subject: `${label}: месячный лимит расходов достигнут`, lines, at: now }));
  }

  /**
   * True for a while after the provider's spend-limit answer. A new month lifts the pause. Once
   * limitRecheckMs has passed, the first caller is the probe (false) and the pause starts over for
   * everyone else: they wait for the probe's outcome, which is another 429 (limitReached, the pause
   * goes on), a response (`record` ends the pause), or nothing that reached the API (the next window
   * lets another probe through).
   */
  blocked(source = "anthropic"): boolean {
    const at = this.limitAt.get(source);
    if (at === undefined) return false;
    const now = this.now();
    if (monthOf(now) !== monthOf(at)) {
      this.limitAt.delete(source);
      return false;
    }
    if (now - at < (this.o.limitRecheckMs ?? 15 * 60_000)) return true;
    this.limitAt.set(source, now);
    return false;
  }

  /** The owner raised the tier: let tasks through again at once. */
  clearLimit(source = "anthropic"): void {
    this.limitAt.delete(source);
  }

  /** The numbers of one UTC day (default: yesterday), month to date as of that day. */
  summary(day = dayOf(this.now() - 24 * 3600 * 1000)): DaySummary {
    const at = Date.parse(`${day}T12:00:00Z`);
    const ids = new Set<string>([...this.sources.keys()]);
    for (const k of this.days.keys()) if (k.endsWith(`|${day}`)) ids.add(k.split("|")[0]);
    return {
      day,
      sources: [...ids].map((id) => {
        const st = this.days.get(`${id}|${day}`);
        const t = this.totals(id, at);
        const sorted = (m: Map<string, number> | undefined) => [...(m || new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]);
        return {
          ...t,
          requests: st?.requests ?? 0,
          failed: st?.failed ?? 0,
          tasks: st?.tasks.size ?? 0,
          models: sorted(st?.models).map(([model, v]) => ({ model, usd: v })),
          topTasks: sorted(st?.tasks).slice(0, 3).map(([taskId, v]) => ({ taskId, usd: v })),
          spendLimitHits: st?.limitHits ?? 0,
        };
      }),
    };
  }

  /**
   * Send the daily summary (to summaryChannels), once per day: a summary already delivered, or being
   * sent, is skipped (a restart around the hour, a second scheduleDaily). `force` sends it again by hand.
   */
  async sendDailySummary(day?: string, opts: { force?: boolean } = {}): Promise<DeliveryReport> {
    const s = this.summary(day);
    const key = `summary:${s.day}`;
    if (!opts.force && (this.state.has(key) || this.inflight.has(key))) return { key, delivered: [], failed: [], skipped: true };
    const lines: string[] = [];
    for (const x of s.sources) {
      const label = this.sources.get(x.source)?.label || x.source;
      lines.push(`${label}: ${usd(x.dayUsd)} за день; месяц ${usd(x.monthUsd)}${x.ceilingUsd ? ` из ${usd(x.ceilingUsd)} (${pct(x.share ?? 0)})` : " (потолок не задан)"}.`);
      if (x.requests) lines.push(`  Задач: ${x.tasks}, запросов: ${x.requests}, неудачных попыток: ${x.failed}.`);
      if (x.models.length) lines.push(`  По моделям: ${x.models.map((m) => `${m.model} ${usd(m.usd)}`).join("; ")}.`);
      if (x.topTasks.length) lines.push(`  Дорогие задачи: ${x.topTasks.map((t) => `${t.taskId} ${usd(t.usd)}`).join("; ")}.`);
      if (x.spendLimitHits) lines.push(`  Лимит расходов поставщика срабатывал: ${x.spendLimitHits} раз.`);
    }
    if (!lines.length) lines.push("Расходов не было.");
    const p = this.deliver({ key, level: "summary", subject: `Расход за ${s.day} (UTC)`, lines, at: this.now() }, this.o.summaryChannels ?? ["telegram"]);
    this.track(p);
    return p;
  }

  /** Wait for every delivery started so far. */
  async flush(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  // ---------------------------------------------------------------------------------------------

  private dayStats(source: string, day: string): DayStats {
    const k = `${source}|${day}`;
    let st = this.days.get(k);
    if (!st) {
      st = { usd: 0, requests: 0, failed: 0, models: new Map(), tasks: new Map(), limitHits: 0 };
      this.days.set(k, st);
      this.prune();
    }
    return st;
  }

  /** Add to the totals; the event's time, or null when it is not a usable spend. */
  private count(e: SpendEvent): number | null {
    if (!e || typeof e.source !== "string" || !Number.isFinite(e.usd) || e.usd < 0) return null;
    const at = e.at !== undefined && Number.isFinite(e.at) ? e.at : this.now();
    const st = this.dayStats(e.source, dayOf(at));
    st.usd += e.usd;
    st.requests++;
    if (e.failed) st.failed++;
    if (e.model) st.models.set(e.model, (st.models.get(e.model) ?? 0) + e.usd);
    if (e.taskId) st.tasks.set(e.taskId, (st.tasks.get(e.taskId) ?? 0) + e.usd);
    const mk = `${e.source}|${monthOf(at)}`;
    this.months.set(mk, (this.months.get(mk) ?? 0) + e.usd);
    return at;
  }

  private prune(): void {
    const oldest = dayOf(this.now() - KEEP_DAYS * 24 * 3600 * 1000);
    for (const k of this.days.keys()) if (k.split("|")[1] < oldest) this.days.delete(k);
    for (const k of this.months.keys()) if (k.split("|")[1] < oldest.slice(0, 7)) this.months.delete(k);
  }

  private checkSource(id: string, at: number): void {
    const s = this.sources.get(id);
    if (!s) return;
    const t = this.totals(id, at);
    const month = monthOf(at);
    if (t.ceilingUsd && t.ceilingUsd > 0) {
      const ths = [...(s.thresholds ?? DEFAULT_THRESHOLDS)].filter((x) => x > 0).sort((a, b) => a - b);
      const crossed = ths.filter((x) => t.monthUsd >= x * t.ceilingUsd!);
      const top = crossed.at(-1);
      if (top !== undefined) {
        const key = `spend:${id}:${month}:${Math.round(top * 100)}`;
        // Alert once for the highest threshold crossed; lower ones are covered by it.
        if (!this.state.has(key) && !this.inflight.has(key)) {
          const own = id === "anthropic" && top >= OWN_LIMIT_SHARE;
          const [y, m] = month.split("-");
          const lines = [
            `Расход за ${MONTHS_RU[Number(m) - 1]} ${y}: ${usd(t.monthUsd)} из ${usd(t.ceilingUsd)} (${pct(t.share ?? 0)}).`,
            own
              ? `Свой лимит — ${pct(OWN_LIMIT_SHARE)} потолка уровня API — пройден. Запросите повышение уровня в консоли Anthropic (E7.6): при 100 % облачный мозг встанет у всех до 1-го числа.`
              : id === "anthropic"
                ? `Свой лимит — ${pct(OWN_LIMIT_SHARE)} потолка уровня API (E7.6).`
                : "Проверьте расход и лимиты у поставщика.",
            `Сегодня (UTC): ${usd(t.dayUsd)}.`,
          ];
          // Delivered: the lower thresholds are covered by this alert too.
          const covered = () => {
            for (const x of crossed) this.state.add(`spend:${id}:${month}:${Math.round(x * 100)}`);
          };
          this.track(this.deliver({ key, level: top >= OWN_LIMIT_SHARE ? "critical" : top >= 0.5 ? "warning" : "info", subject: `${s.label}: ${pct(top)} месячного потолка`, lines, at }, undefined, covered));
        }
      }
    }
    if (s.dailyLimitUsd && s.dailyLimitUsd > 0 && t.dayUsd >= s.dailyLimitUsd) {
      const key = `spend:${id}:${dayOf(at)}:daily`;
      if (!this.state.has(key) && !this.inflight.has(key)) {
        this.track(this.deliver({ key, level: "warning", subject: `${s.label}: дневной лимит ${usd(s.dailyLimitUsd)} пройден`, lines: [`Расход за ${dayOf(at)} (UTC): ${usd(t.dayUsd)}.`, "Проверьте, нет ли зацикленных задач или перебора."], at }));
      }
    }
  }

  private track<T>(p: Promise<T>): void {
    const q = p.catch(() => undefined).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  private async auditLine(): Promise<string> {
    try {
      const h = await this.o.auditHead?.();
      return typeof h === "string" && h.trim() ? h.trim().slice(0, 128) : "недоступен";
    } catch {
      return "недоступен";
    }
  }

  /** Render once and send to every channel (or the named ones); once a channel took it, `onDelivered` (default: mark the key). */
  private async deliver(a: { key: string; level: AlertLevel; subject: string; lines: string[]; at: number }, channels?: readonly string[], onDelivered?: () => void): Promise<DeliveryReport> {
    this.inflight.add(a.key);
    try {
      const footer = [`Журнал аудита: ${await this.auditLine()}`, `Время: ${new Date(a.at).toISOString().replace("T", " ").slice(0, 16)} UTC`, ...(this.o.label ? [`Среда: ${this.o.label}`] : [])];
      const alert: RenderedAlert = { key: a.key, level: a.level, subject: a.subject, text: [`${TAG[a.level]} ${a.subject}`, ...a.lines, "", ...footer].join("\n"), at: a.at };
      const targets = this.o.transports.filter((t) => !channels || channels.includes(t.channel));
      const report: DeliveryReport = { key: a.key, delivered: [], failed: [] };
      const attempts = Math.max(1, this.o.attempts ?? 3);
      await Promise.all(
        targets.map(async (t) => {
          let last = "";
          for (let i = 1; i <= attempts; i++) {
            try {
              await t.send(alert);
              report.delivered.push(t.channel);
              return;
            } catch (e) {
              last = e instanceof Error ? e.message : String(e);
              if (i < attempts) await this.sleep(1000 * 4 ** (i - 1));
            }
          }
          report.failed.push({ channel: t.channel, error: last.slice(0, 300) });
        }),
      );
      if (report.delivered.length) {
        if (onDelivered) onDelivered();
        else this.state.add(a.key);
      } else if (this.o.onUndelivered) this.o.onUndelivered(alert, report);
      else console.error(`[spend-alerts] no channel took "${a.subject}" (${report.failed.map((f) => `${f.channel}: ${f.error}`).join("; ") || "no channels"})`);
      return report;
    } finally {
      this.inflight.delete(a.key);
    }
  }
}

/**
 * Run `fn` every day at hourUtc:minuteUtc (default 04:00 UTC = 09:00 in Tashkent). Returns a stop
 * function. The timer does not keep the process alive.
 */
export function scheduleDaily(fn: () => unknown, opts: { hourUtc?: number; minuteUtc?: number; now?: () => number; setTimer?: (cb: () => void, ms: number) => { unref?: () => void } | unknown; clearTimer?: (t: unknown) => void } = {}): () => void {
  const now = opts.now || (() => Date.now());
  const setTimer = opts.setTimer || ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimer || ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let stopped = false;
  const next = () => {
    const t = now();
    const d = new Date(t);
    let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), opts.hourUtc ?? 4, opts.minuteUtc ?? 0);
    if (at <= t) at += 24 * 3600 * 1000;
    timer = setTimer(() => {
      if (stopped) return;
      try {
        const r = fn();
        if (r && typeof (r as Promise<unknown>).catch === "function") (r as Promise<unknown>).catch(() => undefined);
      } catch {
        /* the next day runs anyway */
      }
      next();
    }, at - t);
    (timer as { unref?: () => void } | null)?.unref?.();
  };
  next();
  return () => {
    stopped = true;
    if (timer !== null) clearTimer(timer);
  };
}
