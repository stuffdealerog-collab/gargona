/**
 * Concurrent reservations: many parallel requests against one balance never overdraw it, duplicates
 * of one capture or one idempotency key collapse into one movement — in one process (where the
 * in-process transaction queue serialises them) and across connections sharing one database file
 * (worker threads with a SQLite connection each, so SQLite's own file lock decides). Postgres row
 * locks are not exercised here: the Postgres path is tested on a fake pool only.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { Ledger, LedgerError } from "../src/ledger/ledger.ts";
import { DAY, openTestDb, T0 } from "./helpers.ts";

test("in-process: 60 parallel reservations of 30 against 1000 credits (serialised by the transaction queue) → exactly 33 succeed, nothing negative", async () => {
  const db = await openTestDb();
  const ledger = new Ledger(db, { now: () => T0 });
  await ledger.grant({ userId: "u", bucket: "bonus", amount: 1000, expiresAt: T0 + DAY, source: "b" });
  const results = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => ledger.reserve({ userId: "u", amount: 30, jobId: `j${i}` })));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const refused = results.filter((r) => r.status === "rejected" && (r.reason as LedgerError).code === "insufficient_credits").length;
  assert.equal(ok, 33);
  assert.equal(refused, 27);
  const b = await ledger.balance("u");
  assert.equal(b.available, 10);
  assert.equal(b.held, 990);
  assert.deepEqual((await ledger.audit()).problems, []);
});

test("parallel duplicates: one idempotency key → one reservation; ten captures → one capture; ten refunds → one refund", async () => {
  const db = await openTestDb();
  const ledger = new Ledger(db, { now: () => T0 });
  await ledger.grant({ userId: "u", bucket: "pack", amount: 100, source: "p" });
  const same = await Promise.all(Array.from({ length: 10 }, () => ledger.reserve({ userId: "u", amount: 40, idempotencyKey: "job-x" })));
  assert.equal(new Set(same.map((r) => r.id)).size, 1);
  assert.equal((await ledger.balance("u")).available, 60);
  const id = same[0].id;
  await Promise.all(Array.from({ length: 10 }, () => ledger.capture({ reservationId: id })));
  assert.equal((await db.all("SELECT id FROM ledger_txns WHERE kind = 'capture'")).length, 1);
  await Promise.all(Array.from({ length: 10 }, () => ledger.refund({ reservationId: id, reason: "flicker" })));
  assert.equal((await db.all("SELECT id FROM ledger_txns WHERE kind = 'refund'")).length, 1);
  assert.equal((await ledger.balance("u")).available, 100);
  assert.deepEqual((await ledger.audit()).problems, []);
});

test("4 worker threads × 40 reservations, one SQLite connection each on one database file: no overdraft, conservation holds", { timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-gateway-"));
  const file = path.join(dir, "ledger.db");
  try {
    const db = await openTestDb(file);
    const ledger = new Ledger(db);
    await ledger.grant({ userId: "shared", bucket: "pack", amount: 500, source: "purchase:test" });
    await db.close();

    const run = (tag: string) =>
      new Promise<{ reserved: number; insufficient: number; captured: number; released: number }>((resolve, reject) => {
        const w = new Worker(new URL("./fixtures/ledger-worker.ts", import.meta.url), { workerData: { file, userId: "shared", ops: 40, amount: 7, tag } });
        w.once("message", resolve);
        w.once("error", reject);
        w.once("exit", (code) => code !== 0 && reject(new Error(`worker ${tag} exited with ${code}`)));
      });
    const outs = await Promise.all(["w1", "w2", "w3", "w4"].map(run));
    const captured = outs.reduce((s, o) => s + o.captured, 0);
    const reserved = outs.reduce((s, o) => s + o.reserved, 0);
    const insufficient = outs.reduce((s, o) => s + o.insufficient, 0);
    assert.equal(reserved + insufficient, 160);
    assert.ok(insufficient > 0, "the balance ran out under contention");
    assert.ok(captured <= 500);

    const db2 = await openTestDb(file);
    const l2 = new Ledger(db2);
    const b = await l2.balance("shared");
    assert.equal(b.available, 500 - captured, "every captured credit left the balance, every released one came back");
    assert.equal(b.held, 0);
    const a = await l2.audit();
    assert.deepEqual(a.problems, []);
    assert.equal(a.totals.captured, captured);
    assert.equal(int((await db2.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM reservations"))?.n), reserved);
    await db2.close();
  } finally {
    // Windows may hold the WAL files of a just-closed connection for a moment; a leftover temp
    // folder must not hide the test's own result.
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch (e) {
      console.warn(`could not remove ${dir}: ${(e as NodeJS.ErrnoException).code}`);
    }
  }
});

function int(v: unknown): number {
  return Number(v ?? 0);
}
