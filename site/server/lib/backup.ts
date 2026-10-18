/**
 * Online SQLite backup with an integrity check and optional encryption (scripts/backup.ts,
 * scripts/backup-decrypt.ts). The copy is made with SQLite's backup API, so it is consistent while
 * the server runs. With a public key the plaintext copy is removed and only `*.sqlite.enc` remains:
 * that is the file that may leave the server (24 §4.12).
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { KeyObject } from "node:crypto";
import { sealBackup } from "./backup-crypto.ts";

export const BACKUP_FILE = /^gargona-site-.*\.sqlite(\.enc)?$/;

/** `PRAGMA integrity_check` plus row counts of the main tables (a restore test at a glance). */
export function verifySqliteFile(file: string): { ok: boolean; problems: string[]; counts: Record<string, number> } {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const rows = db.pragma("integrity_check") as Array<{ integrity_check: string }>;
    const problems = rows.map((r) => r.integrity_check).filter((s) => s !== "ok");
    const counts: Record<string, number> = {};
    for (const table of ["users", "subscriptions", "payments", "license_keys", "devices", "waitlist", "audit_log"]) {
      try {
        counts[table] = (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      } catch {
        // an older database without this table
      }
    }
    return { ok: problems.length === 0, problems, counts };
  } finally {
    db.close();
  }
}

export interface BackupResult {
  file: string;
  encrypted: boolean;
  bytes: number;
  removed: string[];
  counts: Record<string, number>;
}

export async function backupDatabase(opts: {
  dbFile: string;
  outDir: string;
  publicKey?: KeyObject | null;
  keep?: number;
  now?: Date;
}): Promise<BackupResult> {
  fs.mkdirSync(opts.outDir, { recursive: true, mode: 0o700 });
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[:.]/g, "-");
  const plain = path.join(opts.outDir, `gargona-site-${stamp}.sqlite`);
  const src = new Database(opts.dbFile, { readonly: true, fileMustExist: true });
  try {
    await src.backup(plain);
  } finally {
    src.close();
  }
  fs.chmodSync(plain, 0o600);
  // a self-contained file: no -wal/-shm companions next to the copy (or left behind after encryption)
  const copy = new Database(plain);
  try {
    copy.pragma("journal_mode = DELETE");
  } finally {
    copy.close();
  }
  const check = verifySqliteFile(plain);
  if (!check.ok) {
    fs.rmSync(plain, { force: true });
    throw new Error(`backup failed the integrity check: ${check.problems.slice(0, 5).join("; ")}`);
  }
  let file = plain;
  if (opts.publicKey) {
    file = `${plain}.enc`;
    fs.writeFileSync(file, sealBackup(fs.readFileSync(plain), opts.publicKey), { mode: 0o600 });
    for (const f of [plain, `${plain}-wal`, `${plain}-shm`, `${plain}-journal`]) fs.rmSync(f, { force: true });
  }
  const removed = fs
    .readdirSync(opts.outDir)
    .filter((f) => BACKUP_FILE.test(f))
    .sort()
    .reverse()
    .slice(opts.keep ?? 14);
  for (const f of removed) fs.rmSync(path.join(opts.outDir, f), { force: true });
  return { file, encrypted: Boolean(opts.publicKey), bytes: fs.statSync(file).size, removed, counts: check.counts };
}
