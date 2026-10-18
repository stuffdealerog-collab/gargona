/**
 * Check an exported audit journal ON THE OWNER'S COMPUTER (Obsidian «24 Кабинет» §4.9). A check on the
 * server proves nothing: whoever controls the server can rewrite the rows and recompute the chain. What he
 * cannot change are the anchors that already left the server — the «Журнал #N · хеш …» lines in the owner's
 * Telegram and in the alarm mailbox.
 *
 *   npm run audit:verify -- --in gargona-audit.jsonl [--anchors anchors.txt] [--anchors more.eml ...]
 *
 * --anchors: any text files (saved letters, a copy of the bot chat); every «#<id> … <64 hex>» pair in them is
 * an anchor. Exit code 0: the chain is whole and every anchor matches; 1: a row was changed, removed or
 * reordered, or an anchor does not match (the first problem is printed); 2: bad usage.
 * Needs no database and no network.
 */
import fs from "node:fs";
import { verifyAuditChain, type AuditRow } from "../server/domain/audit.ts";
import { args } from "./cli.ts";

const argv = process.argv.slice(2);
const opts = args(argv);
const input = typeof opts.in === "string" ? opts.in : null;
const anchorFiles = argv.flatMap((a, i) => (a === "--anchors" && argv[i + 1] ? [argv[i + 1]] : a.startsWith("--anchors=") ? [a.slice(10)] : []));
if (!input) {
  console.error("Usage: npm run audit:verify -- --in gargona-audit.jsonl [--anchors file ...]");
  process.exit(2);
}

function parseAnchors(text: string): Array<{ id: number; hash: string }> {
  const out: Array<{ id: number; hash: string }> = [];
  const re = /#\s?(\d{1,12})\D{1,40}?([0-9a-f]{64})/gi;
  for (const m of text.matchAll(re)) out.push({ id: Number(m[1]), hash: m[2].toLowerCase() });
  return out;
}

const rows = fs
  .readFileSync(input, "utf8")
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as AuditRow);

const chain = verifyAuditChain(rows);
if (!chain.ok) {
  console.error(`BROKEN at row #${chain.brokenAt}: ${chain.reason}`);
  process.exit(1);
}
console.log(`Chain OK: ${chain.checked} rows, head #${chain.head?.id ?? 0} ${chain.head?.hash ?? ""}`);

const byId = new Map(rows.map((r) => [r.id, r.hash]));
const lastId = rows.length ? rows[rows.length - 1].id : 0;
let anchors = 0;
for (const file of anchorFiles) {
  for (const a of parseAnchors(fs.readFileSync(file, "utf8"))) {
    anchors++;
    const h = byId.get(a.id);
    if (h === undefined) {
      console.error(a.id > lastId ? `ANCHOR #${a.id} is newer than the export (head #${lastId}): rows after the head are missing` : `ANCHOR #${a.id}: the row is missing from the export`);
      process.exit(1);
    }
    if (h !== a.hash) {
      console.error(`ANCHOR #${a.id} does not match: the journal says ${h}, the anchor says ${a.hash}. The journal was changed after this anchor was sent.`);
      process.exit(1);
    }
  }
}
console.log(anchorFiles.length ? `Anchors OK: ${anchors} checked` : "No anchors given: only the chain itself was checked (pass --anchors with saved letters).");
