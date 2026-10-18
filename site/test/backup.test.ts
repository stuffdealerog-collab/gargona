/**
 * Backups (E22.1 kit, 24 §4.12): consistent copy with an integrity check, encrypted with a public key
 * whose private half is not on the server; only the encrypted file remains; the owner's key opens it;
 * the script names the file it made and fails in production without a key (deploy/backup.sh relies on both).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openDb } from "../server/db/index.ts";
import { backupDatabase, verifySqliteFile } from "../server/lib/backup.ts";
import { generateBackupKeyPair, isSealedBackup, loadBackupPrivateKey, loadBackupPublicKey, openBackup, sealBackup } from "../server/lib/backup-crypto.ts";

test("sealed box: round trip, wrong key and tampering are refused, header is authenticated", () => {
  const pair = generateBackupKeyPair("correct horse");
  const other = generateBackupKeyPair();
  const pub = loadBackupPublicKey(pair.publicPem.replace(/\n/g, "\\n"));
  const plain = Buffer.from("SQLite format 3\0 hello world ".repeat(100));
  const sealed = sealBackup(plain, pub);
  assert.ok(isSealedBackup(sealed));
  assert.ok(!sealed.includes(Buffer.from("hello world")), "no plaintext inside");
  assert.deepEqual(openBackup(sealed, loadBackupPrivateKey(pair.privatePem, "correct horse")), plain);
  assert.throws(() => loadBackupPrivateKey(pair.privatePem, "wrong"));
  assert.throws(() => openBackup(sealed, loadBackupPrivateKey(other.privatePem)));
  const flipped = Buffer.from(sealed);
  flipped[flipped.length - 40] ^= 1;
  assert.throws(() => openBackup(flipped, loadBackupPrivateKey(pair.privatePem, "correct horse")));
  const header = Buffer.from(sealed);
  const i = header.indexOf(Buffer.from('"salt":"')) + 9;
  header[i] = header[i] === 0x41 ? 0x42 : 0x41;
  assert.throws(() => openBackup(header, loadBackupPrivateKey(pair.privatePem, "correct horse")));
  assert.throws(() => loadBackupPublicKey(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")), "not a key");
});

test("backupDatabase: integrity-checked copy; with a key only the encrypted file stays; it restores", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-backup-"));
  const dbFile = path.join(dir, "live.sqlite");
  const db = openDb(dbFile);
  db.prepare("INSERT INTO users (created_at, display_name) VALUES (?, ?)").run(Date.now(), "Ислам");
  db.prepare("INSERT INTO waitlist (created_at, updated_at, country, email, locale) VALUES (1, 1, 'UZ', 'a@b.uz', 'uz')").run();
  const out = path.join(dir, "backups");

  const plainRes = await backupDatabase({ dbFile, outDir: out, now: new Date(Date.UTC(2026, 9, 1)) });
  assert.equal(plainRes.encrypted, false);
  assert.equal(plainRes.counts.users, 1);
  assert.ok(verifySqliteFile(plainRes.file).ok);

  const pair = generateBackupKeyPair();
  const encRes = await backupDatabase({ dbFile, outDir: out, publicKey: loadBackupPublicKey(pair.publicPem), now: new Date(Date.UTC(2026, 9, 2)), keep: 14 });
  assert.equal(encRes.encrypted, true);
  assert.match(path.basename(encRes.file), /^gargona-site-2026-10-02T.*\.sqlite\.enc$/);
  assert.equal(fs.existsSync(encRes.file.replace(/\.enc$/, "")), false, "the plaintext copy is removed");
  const sealed = fs.readFileSync(encRes.file);
  assert.ok(!sealed.includes(Buffer.from("a@b.uz")), "no personal data in the clear");
  const restored = path.join(dir, "restored.sqlite");
  fs.writeFileSync(restored, openBackup(sealed, loadBackupPrivateKey(pair.privatePem)));
  const check = verifySqliteFile(restored);
  assert.equal(check.ok, true);
  assert.equal(check.counts.users, 1);
  assert.equal(check.counts.waitlist, 1);

  // retention keeps the newest N
  const kept = await backupDatabase({ dbFile, outDir: out, now: new Date(Date.UTC(2026, 9, 3)), keep: 2 });
  assert.equal(kept.removed.length, 1);
  assert.equal(fs.readdirSync(out).length, 2);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("npm run backup: prints this run's FILE=; in production without BACKUP_PUBLIC_KEY it fails (exit 2) instead of passing silently", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-backup-cli-"));
  openDb(path.join(dataDir, "gargona-site.sqlite")).close();
  const prod = { ...process.env, NODE_ENV: "production", PUBLIC_URL: "https://gargona.example", DATA_DIR: dataDir, APP_SECRET: "backup-cli-secret", LOG_LEVEL: "error" };
  const run = (env: Record<string, string | undefined>) =>
    spawnSync(process.execPath, [path.join(root, "scripts", "backup.ts")], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
  const fileOf = (stdout: string) => /^FILE=(.+)$/m.exec(stdout)?.[1].trim() ?? "";

  const plain = run({ ...prod, BACKUP_PUBLIC_KEY: "" });
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /NOT encrypted/);
  assert.match(fileOf(plain.stdout), /\.sqlite$/, "the copy it made is named, so backup.sh sees it is not .enc");

  const pair = generateBackupKeyPair();
  const sealed = run({ ...prod, BACKUP_PUBLIC_KEY: pair.publicPem.replace(/\n/g, "\\n") });
  assert.equal(sealed.status, 0, sealed.stderr);
  const file = fileOf(sealed.stdout);
  assert.match(file, /\.sqlite\.enc$/);
  assert.ok(fs.existsSync(file));
  assert.equal(sealed.stdout.trim().split(/\r?\n/).at(-1), `FILE=${file}`, "FILE= is the last stdout line");

  // development keeps working without a key (a note, exit 0)
  const dev = run({ ...prod, NODE_ENV: "development", PUBLIC_URL: "http://localhost:5173", BACKUP_PUBLIC_KEY: "" });
  assert.equal(dev.status, 0, dev.stderr);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
