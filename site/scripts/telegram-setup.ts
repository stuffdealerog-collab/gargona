/**
 * One-time Telegram bot setup after deploy: registers the webhook (with the secret token header)
 * and the /start /status /buy /help commands in Russian, Uzbek and English.
 *   npm run telegram:setup
 * Needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and an https PUBLIC_URL reachable from Telegram.
 */
import { setupTelegram } from "../server/telegram/bot.ts";
import { cliDeps } from "./cli.ts";

const deps = await cliDeps();
if (!deps.telegram || !deps.config.TELEGRAM_WEBHOOK_SECRET) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET first.");
  process.exit(1);
}
if (!deps.config.PUBLIC_URL.startsWith("https://")) {
  console.error("Telegram webhooks need an https PUBLIC_URL.");
  process.exit(1);
}
await setupTelegram(deps);
console.log(`Webhook set to ${deps.config.PUBLIC_URL}/api/telegram/webhook; commands registered (ru, uz, en).`);
deps.db.close();
