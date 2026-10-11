/**
 * Consistent online backup of the SQLite database (safe while the server runs):
 *   npm run backup                      → DATA_DIR/backups/gargona-site-<timestamp>.sqlite
 *   npm run backup -- --out /some/dir
 * Keeps the newest 14 backups in that folder. Back up DATA_DIR/keys separately (once): losing the
 * Ed25519 key means every desktop app must fetch a new public key.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { loadConfig } from "../server/config.ts";
import { args, ROOT } from "./cli.ts";

const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const config = loadConfig(process.env, ROOT);
const opts = args();
const outDir = path.resolve(typeof opts.out === "string" ? opts.out : path.join(config.dataDir, "backups"));
fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = path.join(outDir, `gargona-site-${stamp}.sqlite`);
const db = new Database(config.dbFile, { readonly: true, fileMustExist: true });
await db.backup(file);
db.close();
fs.chmodSync(file, 0o600);
const old = fs
  .readdirSync(outDir)
  .filter((f) => /^gargona-site-.*\.sqlite$/.test(f))
  .sort()
  .reverse()
  .slice(14);
for (const f of old) fs.rmSync(path.join(outDir, f));
console.log(`Backup written: ${file}`);
