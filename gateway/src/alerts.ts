/**
 * Messages to the owner from the gateway: a CSAM case on hold, a site credit grant held for review, a
 * sync with the site that stopped. Telegram when GATEWAY_ALERT_TELEGRAM_TOKEN and _CHAT are set (the
 * same bot as the cloud brain's spend alerts may be used), always the log. Messages carry case ids
 * and counts only: no prompts, no user ids, no IPs. One key is sent at most once per `dedupeMs` per
 * process.
 */
export type AlertLevel = "info" | "warning" | "critical";

export interface OwnerAlert {
  /** Deduplication key, e.g. "moderation.csam:<eventId>". */
  key: string;
  level: AlertLevel;
  subject: string;
  text: string;
}

export interface OwnerAlerts {
  send(alert: OwnerAlert): Promise<void>;
}

export interface AlertOptions {
  telegram?: { botToken: string; chatId: string } | null;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  dedupeMs?: number;
  now?: () => number;
}

/** Log + optional Telegram; never throws (an alert that fails is logged). */
export function createOwnerAlerts(opts: AlertOptions = {}): OwnerAlerts {
  const log = opts.log ?? ((line: string) => console.error(line));
  const now = opts.now ?? Date.now;
  const dedupeMs = opts.dedupeMs ?? 6 * 60 * 60_000;
  const sent = new Map<string, number>();
  return {
    async send(a) {
      const t = now();
      const last = sent.get(a.key);
      if (last !== undefined && t - last < dedupeMs) return;
      sent.set(a.key, t);
      log(`[gateway][alert:${a.level}] ${a.subject} — ${a.text}`);
      const tg = opts.telegram;
      if (!tg) return;
      try {
        const res = await (opts.fetch ?? fetch)(`https://api.telegram.org/bot${tg.botToken}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: tg.chatId, text: `${a.level === "critical" ? "КРИТИЧНО. " : ""}${a.subject}\n\n${a.text}`.slice(0, 4000), disable_web_page_preview: true }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) log(`[gateway] alert ${a.key} not delivered to Telegram: HTTP ${res.status}`);
      } catch (e) {
        log(`[gateway] alert ${a.key} not delivered to Telegram: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}

/** Collects alerts (tests). */
export function memoryAlerts(): OwnerAlerts & { sent: OwnerAlert[] } {
  const sent: OwnerAlert[] = [];
  return {
    sent,
    async send(a) {
      sent.push(a);
    },
  };
}
