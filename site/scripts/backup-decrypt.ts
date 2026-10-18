/**
 * Open an encrypted backup on the owner's PC and check that it restores:
 *   npm run backup:decrypt -- --key D:\keys\gargona-backup.key.pem --in gargona-site-….sqlite.enc [--out restored.sqlite]
 * The key's passphrase comes from BACKUP_KEY_PASSPHRASE (deploy/README.md, step 9); `--passphrase` works
 * too, but it stays in the shell history.
 * Writes the SQLite file, runs `PRAGMA integrity_check` and prints row counts. To restore: stop the
 * site, put the file as DATA_DIR/gargona-site.sqlite (remove the -wal/-shm files), start the site.
 */
import fs from "node:fs";
import { verifySqliteFile } from "../server/lib/backup.ts";
import { loadBackupPrivateKey, openBackup } from "../server/lib/backup-crypto.ts";
import { args } from "./cli.ts";

const opts = args();
const keyFile = typeof opts.key === "string" ? opts.key : null;
const input = typeof opts.in === "string" ? opts.in : null;
if (!keyFile || !input) {
  console.error("Usage: npm run backup:decrypt -- --key <private.pem> --in <backup.sqlite.enc> [--out <file.sqlite>]   (passphrase: BACKUP_KEY_PASSPHRASE)");
  process.exit(1);
}
const out = typeof opts.out === "string" ? opts.out : input.replace(/\.enc$/, "") + (input.endsWith(".enc") ? "" : ".sqlite");
if (fs.existsSync(out)) {
  console.error(`${out} already exists: refusing to overwrite.`);
  process.exit(1);
}
const passphrase = typeof opts.passphrase === "string" ? opts.passphrase : process.env.BACKUP_KEY_PASSPHRASE || undefined;
if (typeof opts.passphrase === "string") console.error("Note: a passphrase on the command line stays in the shell history; set BACKUP_KEY_PASSPHRASE instead.");
const plain = openBackup(fs.readFileSync(input), loadBackupPrivateKey(fs.readFileSync(keyFile, "utf8"), passphrase));
fs.writeFileSync(out, plain, { mode: 0o600 });
const check = verifySqliteFile(out);
console.log(`${out}: ${check.ok ? "integrity ok" : `DAMAGED: ${check.problems.join("; ")}`} ${JSON.stringify(check.counts)}`);
process.exitCode = check.ok ? 0 : 1;
