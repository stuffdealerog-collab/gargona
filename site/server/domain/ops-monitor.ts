/**
 * Server watchdogs for the owner (E22.3; Obsidian «24 Кабинет» §4.0, §4.11, §4.12, §4.13):
 *
 * - **getWebhookInfo every 5 minutes.** Whoever takes the bot token (a stolen Telegram session can reach
 *   BotFather) can point the webhook elsewhere and read every message the bot gets. The address and the last
 *   delivery error are compared with the expected ones; a change raises an alarm in both channels once, and the
 *   return to the right address is told too. Only in webhook mode (TELEGRAM_WEBHOOK_SECRET set).
 * - **SSH sign-in letter.** `deploy/ssh/ssh-login-alert.sh` (PAM `pam_exec` on the VPS) runs
 *   `scripts/ssh-login-alert.ts` inside the site container on every SSH session: the journal gets a row (user
 *   name, IP tag — never the address) and the owner an alarm with the anchor in both channels.
 * - **Monthly journal segments.** A past month gets its close anchor (domain/audit.ts) and the owner a letter
 *   with the month's last row and hash; whole months older than five years are dropped.
 */
import type { BaseDeps } from "../deps.ts";
import { notifyOwner } from "../lib/notify.ts";
import { audit, closeAuditSegments, purgeOldAuditSegments } from "./audit.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log" | "telegram" | "appSecret">;

export function opsGet(deps: Pick<BaseDeps, "db">, key: string): string | null {
  const row = deps.db.prepare("SELECT value FROM ops_state WHERE key = ?").get(key) as { value: string | null } | undefined;
  return row?.value ?? null;
}

export function opsSet(deps: Pick<BaseDeps, "db" | "now">, key: string, value: string | null): void {
  deps.db
    .prepare("INSERT INTO ops_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .run(key, value, deps.now());
}

interface WebhookInfo {
  url?: string;
  pending_update_count?: number;
  last_error_date?: number;
  last_error_message?: string;
}

/** The bot's webhook address as `npm run telegram:setup` registers it. */
export function expectedWebhookUrl(deps: Pick<BaseDeps, "config">): string {
  return `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/api/telegram/webhook`;
}

/** One getWebhookInfo check (jobs: every 5 minutes). Returns what it saw (tests). */
export async function checkTelegramWebhook(deps: D): Promise<"skipped" | "ok" | "changed" | "error"> {
  if (!deps.telegram || !deps.config.TELEGRAM_WEBHOOK_SECRET) return "skipped";
  const expected = expectedWebhookUrl(deps);
  let info: WebhookInfo;
  try {
    info = (await deps.telegram.call<WebhookInfo>("getWebhookInfo", {})) ?? {};
  } catch (err) {
    // a revoked token answers 401: three failed checks in a row (15 minutes) are an alarm
    const fails = Number(opsGet(deps, "tg_webhook_fails") ?? "0") + 1;
    opsSet(deps, "tg_webhook_fails", String(fails));
    if (fails === 3) {
      await notifyOwner(deps, {
        kind: "alarm",
        alarm: true,
        text: `Бот не отвечает на getWebhookInfo 15 минут подряд (${String((err as Error)?.message ?? err).slice(0, 120)}). Если токен отозван не вами — порядок действий в 24 §4.14 «Взломан Telegram владельца».`,
      });
    }
    return "error";
  }
  opsSet(deps, "tg_webhook_fails", "0");
  const url = typeof info.url === "string" ? info.url : "";
  const seen = opsGet(deps, "tg_webhook_url");
  opsSet(deps, "tg_webhook_url", url);
  let result: "ok" | "changed" = "ok";
  if (url !== expected && seen !== url) {
    result = "changed";
    audit(deps, "telegram.webhook_changed", { actor: "system", meta: { expected, seen: url ? new URL(url).host : null } });
    await notifyOwner(deps, {
      kind: "alarm",
      alarm: true,
      text: [
        url ? "Адрес вебхука бота изменился" : "Вебхук бота снят",
        `Ожидается: ${expected}`,
        `Сейчас: ${url || "—"}`,
        "Если это не вы: отзовите токен в BotFather, впишите новый в .env и выполните npm run telegram:setup (24 §4.12, §4.14).",
      ].join("\n"),
    });
  } else if (url === expected && seen != null && seen !== expected) {
    audit(deps, "telegram.webhook_restored", { actor: "system" });
    await notifyOwner(deps, { kind: "alarm", text: `Адрес вебхука бота снова верный: ${expected}` });
  }
  // a delivery error Telegram reports (our endpoint failing): once per error
  if (url === expected && info.last_error_date && String(info.last_error_date) !== opsGet(deps, "tg_webhook_error_at")) {
    opsSet(deps, "tg_webhook_error_at", String(info.last_error_date));
    if (deps.now() - info.last_error_date * 1000 < 15 * 60_000) {
      await notifyOwner(deps, {
        kind: "alarm",
        alarm: true,
        anchor: null,
        text: `Telegram не смог доставить обновление боту: ${String(info.last_error_message ?? "").slice(0, 200)} (в очереди ${info.pending_update_count ?? 0})`,
      });
    }
  }
  return result;
}

/** A sign-in over SSH (scripts/ssh-login-alert.ts): journaled and told in both channels at once. */
export async function sshLoginAlert(deps: D, input: { user: string; ip: string | null; service?: string | null }): Promise<void> {
  const user = input.user.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32) || "?";
  const service = (input.service ?? "sshd").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 16);
  audit(deps, "server.ssh_login", { actor: "system", target: user, ip: input.ip, meta: { service } });
  opsSet(deps, "ssh_last_login", String(deps.now()));
  await notifyOwner(deps, {
    kind: "alarm",
    alarm: true,
    text: `Вход на сервер по SSH: пользователь ${user}${input.ip ? `, адрес ${input.ip}` : ""}\nЕсли это не вы — 24 §4.14 «Взломан сервер»: снимок диска, сервер из сети.`,
  });
}

/** Month boundaries of the journal (jobs): close past months with their anchors, drop months past retention. */
export async function auditSegmentJobs(deps: D): Promise<void> {
  for (const s of closeAuditSegments(deps)) {
    await notifyOwner(deps, {
      kind: "anchor",
      anchor: null,
      text: `Сегмент журнала ${s.segment} закрыт: ${s.rows} строк, #${s.firstId}…#${s.lastId}\nПоследняя строка сегмента: #${s.lastId} · хеш ${s.lastHash}\nСохраните это письмо: по нему audit:verify проверит выгрузку следующего месяца.`,
    });
  }
  const purged = purgeOldAuditSegments(deps);
  if (purged.rows) await notifyOwner(deps, { kind: "anchor", anchor: null, text: `Журнал: удалены месяцы до ${purged.before} (${purged.rows} строк) — срок хранения 5 лет` });
}
