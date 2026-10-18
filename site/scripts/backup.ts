/**
 * Consistent online backup of the SQLite database (safe while the server runs):
 *   npm run backup                      → DATA_DIR/backups/gargona-site-<timestamp>.sqlite[.enc]
 *   npm run backup -- --out /some/dir
 * Every copy passes `PRAGMA integrity_check`. With BACKUP_PUBLIC_KEY set (npm run backup:keygen on
 * the owner's PC) only an encrypted `.sqlite.enc` is kept: copy THAT off the server (deploy/backup.sh).
 * Keeps the newest 14 backups in that folder.
 *
 * The last stdout line is `FILE=<path of this run's copy>`: deploy/backup.sh ships exactly that file,
 * never "the newest one in the folder". In production a copy without BACKUP_PUBLIC_KEY is written
 * (a local copy beats none) but the run fails with exit code 2, so the timer turns red and nothing
 * stale or unencrypted leaves the server.
 *
 * DATA_DIR/keys (Ed25519 licence key, app-secret) is not in the database: it is stored once, offline,
 * encrypted, on two USB sticks in different places — never in Telegram or next to these copies
 * (24 §4.12). Losing the Ed25519 key forces every desktop app to fetch a new public key.
 */
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../server/config.ts";
import { backupDatabase } from "../server/lib/backup.ts";
import { loadBackupPublicKey } from "../server/lib/backup-crypto.ts";
import { args, ROOT } from "./cli.ts";

const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const config = loadConfig(process.env, ROOT);
const opts = args();
const outDir = path.resolve(typeof opts.out === "string" ? opts.out : path.join(config.dataDir, "backups"));
const publicKey = config.BACKUP_PUBLIC_KEY ? loadBackupPublicKey(config.BACKUP_PUBLIC_KEY) : null;

const res = await backupDatabase({ dbFile: config.dbFile, outDir, publicKey });
console.log(`Backup written: ${res.file} (${res.bytes} bytes, integrity ok, ${JSON.stringify(res.counts)})`);
if (!res.encrypted) {
  console.error(
    config.isProd
      ? "ERROR: BACKUP_PUBLIC_KEY is not set, so this copy is NOT encrypted and must not leave the server (24 §4.12). " +
          "Set it in .env (npm run backup:keygen on the owner's PC) and run the backup again."
      : "Note: not encrypted (BACKUP_PUBLIC_KEY is empty).",
  );
  if (config.isProd) process.exitCode = 2;
}
console.log(`FILE=${res.file}`);
