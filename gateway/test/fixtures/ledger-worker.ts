/**
 * Worker for test/ledger-concurrency.test.ts: its own SQLite connection to a shared database file,
 * so reservations of several workers really contend for the write lock (like several gateway processes).
 */
import { parentPort, workerData } from "node:worker_threads";
import { Ledger, LedgerError } from "../../src/ledger/ledger.ts";
import { openSqlite } from "../../src/storage/db.ts";

const { file, userId, ops, amount, tag } = workerData as { file: string; userId: string; ops: number; amount: number; tag: string };
const db = openSqlite(file, { busyTimeoutMs: 60_000 });
const ledger = new Ledger(db);
const out = { reserved: 0, insufficient: 0, captured: 0, released: 0 };
for (let i = 0; i < ops; i++) {
  try {
    const r = await ledger.reserve({ userId, amount, idempotencyKey: `${tag}-${i}` });
    out.reserved++;
    if (i % 3 === 0) {
      await ledger.refund({ reservationId: r.id, reason: "provider_error" });
      out.released += amount;
    } else {
      await ledger.capture({ reservationId: r.id });
      await ledger.capture({ reservationId: r.id }); // a retried capture changes nothing
      out.captured += amount;
    }
  } catch (e) {
    if (e instanceof LedgerError && e.code === "insufficient_credits") out.insufficient++;
    else throw e;
  }
}
await db.close();
parentPort!.postMessage(out);
