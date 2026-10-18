/**
 * Export the audit journal (hash chain) as JSON lines for checking on the owner's computer (Obsidian
 * «24 Кабинет» §4.9):
 *
 *   docker compose exec site npm run audit:export > gargona-audit.jsonl
 *   (or download it in /admin → «Журнал»)
 *
 * Then on the owner's PC: npm run audit:verify -- --in gargona-audit.jsonl --anchors <letters or notes>.
 * The journal holds ids, masks and IP tags only — no codes, tokens, e-mails or addresses.
 */
import { audit } from "../server/domain/audit.ts";
import { cliDeps } from "./cli.ts";

const deps = await cliDeps();
try {
  const rows = deps.db.prepare("SELECT * FROM audit_log ORDER BY id").all();
  for (const r of rows) process.stdout.write(`${JSON.stringify(r)}\n`);
  audit(deps, "audit.exported", { actor: "cli", meta: { rows: rows.length } });
} finally {
  deps.db.close();
}
