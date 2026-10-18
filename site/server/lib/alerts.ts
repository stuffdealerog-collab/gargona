/**
 * Alarms for the owner (Obsidian «24 Кабинет» §4.11, §3.3): a log line that starts with «ALERT» and,
 * when ALERT_EMAIL is set, a letter to that separate mailbox. Best effort: an alarm never breaks the
 * request that raised it. The Telegram channel of alarms and the daily summary are E22.3.
 * Never put secrets or personal data into an alarm: it leaves the server.
 */
import type { BaseDeps } from "../deps.ts";

export async function sendAlert(
  deps: Pick<BaseDeps, "config" | "mailer" | "log">,
  subject: string,
  details: Record<string, unknown> = {},
): Promise<boolean> {
  deps.log.warn(`ALERT ${subject}`, details);
  const to = deps.config.ALERT_EMAIL;
  if (!to) return false;
  const host = (() => {
    try {
      return new URL(deps.config.PUBLIC_URL).host;
    } catch {
      return "gargona";
    }
  })();
  const lines = Object.entries(details).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  try {
    await deps.mailer.send({
      to,
      subject: `[Gargona alert] ${subject}`,
      text: [`${subject}`, "", ...lines, "", `Server: ${host}`, `Time: ${new Date().toISOString()}`].join("\n"),
    });
    return true;
  } catch (err) {
    deps.log.error("alert email failed", { error: String((err as Error)?.message ?? err) });
    return false;
  }
}
