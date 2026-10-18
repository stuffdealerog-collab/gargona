/**
 * Send a test alarm to ALERT_EMAIL through SMTP_URL (К0-0 criterion 6: «тестовое письмо дошло до
 * ящика тревог»):   npm run alert:test
 * Exits 1 when ALERT_EMAIL is not set or the letter could not be sent.
 */
import { sendAlert } from "../server/lib/alerts.ts";
import { cliDeps } from "./cli.ts";

const deps = await cliDeps();
try {
  if (!deps.config.ALERT_EMAIL) {
    console.error("ALERT_EMAIL is not set in .env: nowhere to send the test alarm.");
    process.exitCode = 1;
  } else {
    const ok = await sendAlert(deps, "Test alarm: the alert mailbox works", { mailer: deps.mailer.mode });
    if (deps.mailer.mode !== "smtp") console.error("SMTP_URL is not set: the letter was printed to the console, not sent.");
    console.error(ok ? `Test alarm handed to the mailer for ${deps.config.ALERT_EMAIL}. Check that mailbox.` : "The test alarm could not be sent (see the log above).");
    if (!ok || deps.mailer.mode !== "smtp") process.exitCode = 1;
  }
} finally {
  deps.db.close();
}
