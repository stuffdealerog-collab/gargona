/**
 * Tell the owner about an SSH sign-in on the VPS (E22.3; Obsidian «24 Кабинет» §4.11, §4.13). Called on the
 * host by deploy/ssh/ssh-login-alert.sh (PAM pam_exec, session open) through
 *   docker compose exec -T site node scripts/ssh-login-alert.ts --user <PAM_USER> --ip <PAM_RHOST> --service <PAM_SERVICE>
 * The journal gets a row (IP as its tag only), the owner an alarm in Telegram and by letter with the anchor.
 * Exit code 0 even when a channel fails (a sign-in is never blocked by the alert).
 */
import { sshLoginAlert } from "../server/domain/ops-monitor.ts";
import { args, cliDeps } from "./cli.ts";

const opts = args();
const user = typeof opts.user === "string" ? opts.user : "";
const ip = typeof opts.ip === "string" && /^[0-9a-fA-F:.]{2,64}$/.test(opts.ip) ? opts.ip : null;
const service = typeof opts.service === "string" ? opts.service : "sshd";
if (!user) {
  console.error("Usage: node scripts/ssh-login-alert.ts --user <name> [--ip <address>] [--service sshd]");
  process.exit(2);
}
const deps = await cliDeps();
try {
  await sshLoginAlert(deps, { user, ip, service });
} catch (err) {
  console.error(`ssh-login-alert: ${String((err as Error)?.message ?? err)}`);
} finally {
  deps.db.close();
}
