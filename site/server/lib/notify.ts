/**
 * Messages to the owner in two channels (Obsidian «24 Кабинет» §4.11): the bot (Telegram) and a letter to
 * the separate alarm mailbox (ALERT_EMAIL). Every message ends with the journal head — number and hash —
 * so each one is also an anchor kept off the server (§4.9): the server can send a letter but cannot take
 * it back. Best effort: a notice never breaks the request that raised it.
 *
 * - immediately, both channels: every batch, a CLI batch waiting for approval, every revocation, passkey
 *   changes, a limit raise request, alarms; after every other admin action — a short anchor;
 * - activations: at once, but above 10 an hour they wait for the hourly digest (server/jobs.ts);
 * - once a day: a summary with the daily anchor (server/jobs.ts).
 * Never put a plain code, a token or personal data (e-mail, @username) into a notice.
 */
import type { BaseDeps } from "../deps.ts";
import { auditHead, auditSegment } from "../domain/audit.ts";
import { escapeHtml } from "../telegram/client.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log" | "telegram">;

export interface OwnerNotice {
  /** Kind for the notices table: 'batch', 'activation', 'revoke', 'alarm', 'anchor', 'daily', … */
  kind: string;
  /** Plain text (no HTML); the first line is the subject of the letter. */
  text: string;
  /** Record an anchor row (24 §5.2 audit_anchors). Default 'action'. null: no anchor row. */
  anchor?: "action" | "daily" | null;
  alarm?: boolean;
}

/** Telegram chats of the owner: the bootstrapped owner's own Telegram, else ADMIN_TELEGRAM_IDS. */
export function ownerChatIds(deps: Pick<BaseDeps, "db" | "config">): string[] {
  const row = deps.db
    .prepare(
      `SELECT i.provider_uid FROM staff s JOIN identities i ON i.user_id = s.user_id AND i.provider = 'telegram'
       WHERE s.role = 'owner' AND s.revoked_at IS NULL ORDER BY i.id LIMIT 1`,
    )
    .get() as { provider_uid: string } | undefined;
  return row ? [row.provider_uid] : [...deps.config.ADMIN_TELEGRAM_IDS];
}

function headLine(deps: Pick<BaseDeps, "db">): { line: string; head: ReturnType<typeof auditHead> } {
  const head = auditHead(deps);
  return { head, line: head ? `Журнал #${head.id} · хеш ${head.hash}` : "Журнал пуст" };
}

/** Send now, both channels; records the notice (and the anchor). Resolves when both attempts ended. */
export async function notifyOwner(deps: D, n: OwnerNotice): Promise<void> {
  const { line, head } = headLine(deps);
  const body = `${n.text}\n\n${line}`;
  const now = deps.now();
  let tgOk = false;
  let mailOk = false;
  try {
    deps.db.prepare("INSERT INTO owner_notices (kind, text, created_at, sent_at) VALUES (?, ?, ?, ?)").run(n.kind, n.text, now, now);
  } catch (err) {
    deps.log.error("owner notice not recorded", { error: String((err as Error)?.message ?? err) });
  }
  if (deps.telegram) {
    // Telegram takes 4 096 characters; the journal head (the anchor) is kept whatever is cut
    const tgText = body.length > 3800 ? `${n.text.slice(0, 3600)}…\n\n${line}` : body;
    for (const chat of ownerChatIds(deps)) {
      try {
        await deps.telegram.call("sendMessage", { chat_id: Number(chat), text: escapeHtml(tgText), parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        tgOk = true;
      } catch (err) {
        deps.log.warn("owner notice: Telegram failed", { error: String((err as Error)?.message ?? err) });
      }
    }
  }
  const to = deps.config.ALERT_EMAIL;
  if (to) {
    const subject = n.text.split("\n")[0].slice(0, 140);
    try {
      await deps.mailer.send({ to, subject: `[Gargona${n.alarm ? " alert" : ""}] ${subject}`, text: `${body}\n\nServer: ${hostOf(deps)}\nTime: ${new Date(now).toISOString()}` });
      mailOk = true;
    } catch (err) {
      deps.log.error("owner notice: mail failed", { error: String((err as Error)?.message ?? err) });
    }
  }
  if (!deps.telegram && !to) deps.log.warn(`OWNER ${n.alarm ? "ALERT " : ""}${n.text.split("\n")[0]}`, { head: head?.id ?? null });
  const anchor = n.anchor === undefined ? "action" : n.anchor;
  if (anchor && head) {
    try {
      deps.db
        .prepare("INSERT INTO audit_anchors (segment, last_id, last_hash, reason, created_at, sent_tg_at, sent_mail_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(auditSegment(now), head.id, head.hash, anchor, now, tgOk ? now : null, mailOk ? now : null);
    } catch (err) {
      deps.log.error("anchor not recorded", { error: String((err as Error)?.message ?? err) });
    }
  }
}

export const ACTIVATIONS_PER_HOUR_IMMEDIATE = 10;

/** An activation: at once, unless more than 10 went out this hour — then it waits for the hourly digest. */
export async function notifyActivation(deps: D, text: string): Promise<void> {
  const since = deps.now() - 3_600_000;
  const sent = (deps.db.prepare("SELECT COUNT(*) AS n FROM owner_notices WHERE kind = 'activation' AND created_at >= ?").get(since) as { n: number }).n;
  if (sent < ACTIVATIONS_PER_HOUR_IMMEDIATE) return notifyOwner(deps, { kind: "activation", text, anchor: null });
  deps.db.prepare("INSERT INTO owner_notices (kind, text, created_at, sent_at) VALUES ('activation', ?, ?, NULL)").run(text, deps.now());
}

/** Send queued activations as one message (jobs: hourly). */
export async function flushQueuedActivations(deps: D): Promise<number> {
  const rows = deps.db.prepare("SELECT id, text FROM owner_notices WHERE sent_at IS NULL ORDER BY id LIMIT 500").all() as Array<{ id: number; text: string }>;
  if (!rows.length) return 0;
  const oldest = (deps.db.prepare("SELECT MIN(created_at) AS t FROM owner_notices WHERE sent_at IS NULL").get() as { t: number }).t;
  if (deps.now() - oldest < 3_600_000) return 0;
  const now = deps.now();
  deps.db.prepare(`UPDATE owner_notices SET sent_at = ? WHERE id IN (${rows.map(() => "?").join(",")})`).run(now, ...rows.map((r) => r.id));
  await notifyOwner(deps, { kind: "digest", text: [`Активации за час: ${rows.length}`, ...rows.map((r) => `· ${r.text}`)].join("\n"), anchor: null });
  return rows.length;
}

/** Fire and forget from a request handler (the response does not wait for Telegram or SMTP). */
export function notifyLater(deps: D, n: OwnerNotice): void {
  void notifyOwner(deps, n).catch((err) => deps.log.error("owner notice failed", { error: String((err as Error)?.message ?? err) }));
}

function hostOf(deps: Pick<BaseDeps, "config">): string {
  try {
    return new URL(deps.config.PUBLIC_URL).host;
  } catch {
    return "gargona";
  }
}
