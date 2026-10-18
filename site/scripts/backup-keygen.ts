/**
 * Make the backup key pair ON THE OWNER'S PC, not on the server:
 *   $env:BACKUP_KEY_PASSPHRASE = …   (PowerShell, read with Read-Host: deploy/README.md, step 9)
 *   npm run backup:keygen -- --out D:\keys
 * The passphrase comes from BACKUP_KEY_PASSPHRASE. `--passphrase "…"` still works, but it stays in the
 * shell history (PSReadLine), so the script warns about it.
 * Writes gargona-backup.key.pem (private: keep offline, two copies, never on the server or in
 * Telegram) and prints the public key as one .env line for the server: BACKUP_PUBLIC_KEY="…".
 */
import fs from "node:fs";
import path from "node:path";
import { generateBackupKeyPair } from "../server/lib/backup-crypto.ts";
import { args } from "./cli.ts";

const opts = args();
const outDir = path.resolve(typeof opts.out === "string" ? opts.out : ".");
const passphrase = typeof opts.passphrase === "string" ? opts.passphrase : process.env.BACKUP_KEY_PASSPHRASE || undefined;
if (typeof opts.passphrase === "string") console.error("Note: a passphrase on the command line stays in the shell history; set BACKUP_KEY_PASSPHRASE instead.");
const file = path.join(outDir, "gargona-backup.key.pem");
if (fs.existsSync(file)) {
  console.error(`${file} already exists: refusing to overwrite a backup key.`);
  process.exit(1);
}
const { publicPem, privatePem } = generateBackupKeyPair(passphrase);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(file, privatePem, { mode: 0o600 });
console.error(`Private key: ${file}${passphrase ? " (encrypted with your passphrase)" : " (NOT passphrase-protected)"}. Keep it offline.`);
console.log(`BACKUP_PUBLIC_KEY="${publicPem.trim().replace(/\n/g, "\\n")}"`);
