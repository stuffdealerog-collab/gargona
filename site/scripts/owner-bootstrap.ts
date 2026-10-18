/**
 * First setup of the owner's passkeys (Obsidian «24 Кабинет» §4.10):
 *
 *   docker compose exec site npm run owner:bootstrap
 *
 * Prints a one-time link (10 minutes). Open it THROUGH THE TUNNEL, signed in on the site with the Telegram
 * account listed in ADMIN_TELEGRAM_IDS, and register two passkeys there: the main one (phone) and a spare
 * hardware key kept elsewhere. The link belongs to the first browser session that opens it.
 *
 * If an owner or passkeys already exist, this REVOKES every passkey, alarms the owner in Telegram and by
 * letter, and puts the admin into a 72-hour quarantine (no issuing, no caps, no passkey changes). That is the
 * path for «all keys lost» — and the reason a stolen shell cannot quietly add its own passkey.
 */
import { createBootstrap } from "../server/domain/owner.ts";
import { notifyOwner } from "../server/lib/notify.ts";
import { cliDeps } from "./cli.ts";

const deps = await cliDeps();
try {
  if (!deps.config.ADMIN_TELEGRAM_IDS.length) {
    console.error("ADMIN_TELEGRAM_IDS is empty: set the owner's numeric Telegram id in .env first.");
    process.exitCode = 1;
  } else {
    const r = createBootstrap(deps);
    if (r.reset) {
      await notifyOwner(deps, {
        kind: "alarm",
        alarm: true,
        text: `Повторная первая настройка владельца с сервера: отозвано passkey — ${r.reset.passkeysRevoked}; админка в карантине до ${new Date(r.reset.quarantineUntil).toISOString().slice(0, 16)} UTC. Если это не вы — сервер скомпрометирован (24 §4.14).`,
      });
    } else {
      await notifyOwner(deps, { kind: "passkey", text: "С сервера выдана ссылка первой настройки владельца (10 минут)" });
    }
    console.log(
      [
        r.reset
          ? `An owner or passkeys existed: ${r.reset.passkeysRevoked} passkey(s) revoked, quarantine until ${new Date(r.reset.quarantineUntil).toISOString()}. The owner was alarmed.`
          : "No owner yet.",
        "",
        "Open this link through the WireGuard tunnel within 10 minutes, signed in with the owner's Telegram:",
        r.url,
        "",
        "Register two passkeys there (phone + spare hardware key). The link works for one browser session only.",
      ].join("\n"),
    );
  }
} finally {
  deps.db.close();
}
