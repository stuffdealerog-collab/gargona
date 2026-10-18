/**
 * Ledger invariants (E6.1 acceptance: reserve, capture and refund reconcile to the credit, also
 * across failures): no negative balances, conservation, idempotent capture and refund, spend order,
 * expiry rules of 04 §6.1, subscription carry-over cap.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Ledger, LedgerError, RENEWAL_WINDOW_MS, type Bucket } from "../src/ledger/ledger.ts";
import type { SqlDb } from "../src/storage/db.ts";
import { createClock, DAY, openTestDb, prng, seqIds } from "./helpers.ts";

async function setup() {
  const db = await openTestDb();
  const clock = createClock();
  const ledger = new Ledger(db, { now: clock.fn, ids: seqIds() });
  return { db, clock, ledger };
}

async function assertAudit(ledger: Ledger) {
  const a = await ledger.audit();
  assert.deepEqual(a.problems, [], "ledger invariants hold");
  assert.equal(a.totals.sum, 0);
  return a;
}

const rejects = (code: string) => (e: unknown) => e instanceof LedgerError && e.code === code;

test("grant → reserve → capture moves credits to revenue; release returns them; every step balanced", async () => {
  const { clock, ledger } = await setup();
  await ledger.grant({ userId: "u1", bucket: "bonus", amount: 200, expiresAt: clock.now + 90 * DAY, source: "beta_key" });
  const r = await ledger.reserve({ userId: "u1", amount: 75, jobId: "job-a" });
  assert.equal(r.status, "held");
  assert.deepEqual((await ledger.balance("u1")).available, 125);
  assert.equal((await ledger.balance("u1")).held, 75);
  await assertAudit(ledger);

  const c = await ledger.capture({ reservationId: r.id });
  assert.equal(c.status, "captured");
  assert.equal(c.captured, 75);
  const b = await ledger.balance("u1");
  assert.equal(b.available, 125);
  assert.equal(b.held, 0);
  const a = await assertAudit(ledger);
  assert.deepEqual(a.totals, { issued: 200, available: 125, held: 0, captured: 75, expired: 0, revoked: 0, sum: 0 });

  const r2 = await ledger.reserve({ userId: "u1", amount: 25 });
  const rel = await ledger.refund({ reservationId: r2.id, reason: "provider_error" });
  assert.equal(rel.status, "released");
  assert.equal((await ledger.balance("u1")).available, 125);
  await assertAudit(ledger);
});

test("insufficient credits: nothing moves, balance never goes negative", async () => {
  const { clock, ledger, db } = await setup();
  await ledger.grant({ userId: "u1", bucket: "bonus", amount: 10, expiresAt: clock.now + DAY, source: "t" });
  await assert.rejects(ledger.reserve({ userId: "u1", amount: 11 }), (e: unknown) => rejects("insufficient_credits")(e) && (e as LedgerError).details.available === 10);
  await assert.rejects(ledger.reserve({ userId: "nobody", amount: 1 }), rejects("insufficient_credits"));
  assert.equal((await ledger.balance("u1")).available, 10);
  assert.equal((await db.all("SELECT * FROM reservations")).length, 0);
  // The database refuses an overdraft even if code tried one.
  await assert.rejects(db.run("UPDATE accounts SET balance = -1 WHERE kind = 'grant'"));
  await assertAudit(ledger);
});

test("amount validation: whole positive credits only", async () => {
  const { ledger, clock } = await setup();
  await ledger.grant({ userId: "u1", bucket: "pack", amount: 50, source: "purchase:1" });
  for (const bad of [0, -5, 1.5, Number.NaN, 1e12]) await assert.rejects(ledger.reserve({ userId: "u1", amount: bad }), rejects("invalid_amount"));
  await assert.rejects(ledger.grant({ userId: "u1", bucket: "bonus", amount: 0, expiresAt: clock.now + DAY, source: "x" }), rejects("invalid_amount"));
});

test("spend order: earliest expiry first; equal date bonus → subscription → pack; packs always last", async () => {
  const { clock, ledger } = await setup();
  const end = clock.now + 30 * DAY;
  const pack = await ledger.grant({ userId: "u1", bucket: "pack", amount: 100, source: "purchase:p1" });
  const sub = await ledger.grant({ userId: "u1", bucket: "subscription", amount: 100, expiresAt: end, source: "sub:oct" });
  const bonus = await ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: end, source: "beta" });
  const early = await ledger.grant({ userId: "u1", bucket: "subscription", amount: 30, expiresAt: clock.now + 5 * DAY, source: "sub:old" });
  const r = await ledger.reserve({ userId: "u1", amount: 280 });
  assert.deepEqual(
    r.parts.map((p) => [p.grantId, p.held]),
    [
      [early.grantId, 30],
      [bonus.grantId, 100],
      [sub.grantId, 100],
      [pack.grantId, 50],
    ],
  );
  const b = await ledger.balance("u1");
  assert.deepEqual(b.buckets, { bonus: 0, subscription: 0, pack: 50 });
  await assertAudit(ledger);
});

test("partial capture consumes in spend order and returns the rest to the later grants", async () => {
  const { clock, ledger } = await setup();
  const bonus = await ledger.grant({ userId: "u1", bucket: "bonus", amount: 40, expiresAt: clock.now + DAY, source: "b" });
  const pack = await ledger.grant({ userId: "u1", bucket: "pack", amount: 100, source: "p" });
  const r = await ledger.reserve({ userId: "u1", amount: 90 });
  const c = await ledger.capture({ reservationId: r.id, amount: 60 });
  assert.equal(c.captured, 60);
  assert.deepEqual(
    c.parts.map((p) => [p.grantId, p.held, p.captured]),
    [
      [bonus.grantId, 40, 40],
      [pack.grantId, 50, 20],
    ],
  );
  const b = await ledger.balance("u1");
  assert.deepEqual(b.buckets, { bonus: 0, subscription: 0, pack: 80 });
  await assertAudit(ledger);
  // Refund after a partial capture gives back exactly what was captured, to where it came from.
  const rf = await ledger.refund({ reservationId: r.id, reason: "flicker" });
  assert.equal(rf.status, "refunded");
  assert.deepEqual((await ledger.balance("u1")).buckets, { bonus: 40, subscription: 0, pack: 100 });
  await assertAudit(ledger);
});

test("capture and refund are idempotent; illegal transitions are refused", async () => {
  const { clock, ledger, db } = await setup();
  await ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: clock.now + DAY, source: "b" });
  const r = await ledger.reserve({ userId: "u1", amount: 30 });
  await ledger.capture({ reservationId: r.id });
  await ledger.capture({ reservationId: r.id }); // replay without a key: no second capture
  await ledger.capture({ reservationId: r.id, amount: 30, idempotencyKey: "cap-1" });
  await ledger.capture({ reservationId: r.id, amount: 30, idempotencyKey: "cap-1" });
  await assert.rejects(ledger.capture({ reservationId: r.id, amount: 10 }), rejects("invalid_state"));
  const captures = await db.all("SELECT id FROM ledger_txns WHERE kind = 'capture'");
  assert.equal(captures.length, 1);
  await ledger.refund({ reservationId: r.id, reason: "morphing" });
  await ledger.refund({ reservationId: r.id, reason: "morphing" });
  await ledger.refund({ reservationId: r.id, reason: "morphing", idempotencyKey: "rf-1" });
  assert.equal((await db.all("SELECT id FROM ledger_txns WHERE kind = 'refund'")).length, 1);
  assert.equal((await ledger.balance("u1")).available, 100);
  await assert.rejects(ledger.capture({ reservationId: r.id }), rejects("invalid_state"), "no capture after a refund");

  const r2 = await ledger.reserve({ userId: "u1", amount: 5 });
  await ledger.refund({ reservationId: r2.id, reason: "timeout" });
  await assert.rejects(ledger.capture({ reservationId: r2.id }), rejects("invalid_state"), "no capture after a release");
  await assert.rejects(ledger.capture({ reservationId: "missing" }), rejects("not_found"));
  await assertAudit(ledger);
});

test("idempotency keys: a replay returns the first result, a different request with the same key conflicts", async () => {
  const { clock, ledger, db } = await setup();
  const g1 = await ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: clock.now + DAY, source: "b", idempotencyKey: "g-1" });
  const g2 = await ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: clock.now + DAY, source: "b", idempotencyKey: "g-1" });
  assert.deepEqual(g2, g1);
  await assert.rejects(
    ledger.grant({ userId: "u1", bucket: "bonus", amount: 101, expiresAt: clock.now + DAY, source: "b", idempotencyKey: "g-1" }),
    rejects("idempotency_conflict"),
  );
  // Keys are per user: another user's "g-1" is a different request.
  await ledger.grant({ userId: "u2", bucket: "bonus", amount: 5, expiresAt: clock.now + DAY, source: "b", idempotencyKey: "g-1" });

  const r1 = await ledger.reserve({ userId: "u1", amount: 10, idempotencyKey: "job-1" });
  const r2 = await ledger.reserve({ userId: "u1", amount: 10, idempotencyKey: "job-1" });
  assert.equal(r2.id, r1.id);
  await assert.rejects(ledger.reserve({ userId: "u1", amount: 11, idempotencyKey: "job-1" }), rejects("idempotency_conflict"));
  assert.equal((await db.all("SELECT id FROM reservations")).length, 1);
  assert.equal((await ledger.balance("u1")).available, 90);
  await assertAudit(ledger);
});

test("purchased credits never expire; bonus expires at its date; subscription after the renewal window", async () => {
  const { clock, ledger } = await setup();
  await assert.rejects(ledger.grant({ userId: "u1", bucket: "pack", amount: 10, expiresAt: clock.now + DAY, source: "p" }), rejects("invalid_grant"));
  await assert.rejects(ledger.grant({ userId: "u1", bucket: "bonus", amount: 10, source: "b" }), rejects("invalid_grant"));
  await assert.rejects(ledger.grant({ userId: "u1", bucket: "subscription", amount: 10, source: "s" }), rejects("invalid_grant"));
  await assert.rejects(ledger.grant({ userId: "u1", bucket: "bonus", amount: 10, expiresAt: clock.now - 1, source: "b" }), rejects("invalid_grant"));

  await ledger.grant({ userId: "u1", bucket: "pack", amount: 100, source: "purchase:1" });
  await ledger.grant({ userId: "u1", bucket: "bonus", amount: 200, expiresAt: clock.now + 90 * DAY, source: "beta" });
  await ledger.grant({ userId: "u1", bucket: "subscription", amount: 300, expiresAt: clock.now + 30 * DAY, source: "sub" });

  clock.advance(30 * DAY);
  assert.deepEqual((await ledger.balance("u1")).buckets, { bonus: 200, subscription: 0, pack: 100 }, "subscription credits are not spendable after the period");
  assert.deepEqual(await ledger.expireDue(), { grants: 0, credits: 0 }, "but are swept only after the renewal window");
  clock.advance(RENEWAL_WINDOW_MS);
  assert.deepEqual(await ledger.expireDue(), { grants: 1, credits: 300 });
  clock.advance(60 * DAY);
  assert.deepEqual(await ledger.expireDue(), { grants: 1, credits: 200 });
  clock.advance(100 * 365 * DAY);
  assert.deepEqual(await ledger.expireDue(), { grants: 0, credits: 0 });
  assert.deepEqual((await ledger.balance("u1")).buckets, { bonus: 0, subscription: 0, pack: 100 });
  const a = await assertAudit(ledger);
  assert.equal(a.totals.expired, 500);
});

test("held credits survive their grant's expiry; a refund after expiry comes back as a short grace grant", async () => {
  const { clock, ledger } = await setup();
  const g = await ledger.grant({ userId: "u1", bucket: "bonus", amount: 50, expiresAt: clock.now + DAY, source: "b" });
  const r = await ledger.reserve({ userId: "u1", amount: 20 });
  clock.advance(2 * DAY);
  assert.deepEqual(await ledger.expireDue(), { grants: 1, credits: 30 }, "only the unheld part expires");
  await ledger.refund({ reservationId: r.id, reason: "provider_error" });
  const b = await ledger.balance("u1");
  assert.equal(b.available, 20);
  assert.equal(b.grants.length, 1);
  assert.notEqual(b.grants[0].id, g.grantId);
  assert.match(b.grants[0].source, /^refund_grace:/);
  assert.equal(b.grants[0].expiresAt, clock.now + 7 * DAY);
  await assertAudit(ledger);
});

test("subscription renewal carries unspent credits within 2 monthly norms; the excess expires; downgrade uses the new norm", async () => {
  const { clock, ledger } = await setup();
  const periodEnd = clock.now + 30 * DAY;
  await ledger.grant({ userId: "u1", bucket: "subscription", amount: 700, expiresAt: periodEnd, source: "creator:oct" });
  await ledger.capture({ reservationId: (await ledger.reserve({ userId: "u1", amount: 100 })).id });
  clock.set(periodEnd + 3_600_000); // the renewal webhook comes an hour after the period end
  const renew = await ledger.renewSubscription({ userId: "u1", monthlyNorm: 700, periodEnd: periodEnd + 30 * DAY, source: "creator:nov", idempotencyKey: "nov" });
  assert.deepEqual({ issued: renew.issued, carried: renew.carried, expired: renew.expired }, { issued: 700, carried: 600, expired: 0 });
  assert.equal((await ledger.balance("u1")).buckets.subscription, 1300);
  const replay = await ledger.renewSubscription({ userId: "u1", monthlyNorm: 700, periodEnd: periodEnd + 30 * DAY, source: "creator:nov", idempotencyKey: "nov" });
  assert.deepEqual(replay, renew);

  clock.set(periodEnd + 30 * DAY + 1000);
  const r2 = await ledger.renewSubscription({ userId: "u1", monthlyNorm: 700, periodEnd: periodEnd + 60 * DAY, source: "creator:dec", idempotencyKey: "dec" });
  assert.deepEqual({ carried: r2.carried, expired: r2.expired }, { carried: 700, expired: 600 }, "bucket capped at 2 × 700");
  assert.equal((await ledger.balance("u1")).buckets.subscription, 1400);

  clock.set(periodEnd + 60 * DAY + 1000);
  const down = await ledger.renewSubscription({ userId: "u1", monthlyNorm: 300, periodEnd: periodEnd + 90 * DAY, source: "start:jan", idempotencyKey: "jan" });
  assert.deepEqual({ carried: down.carried, expired: down.expired }, { carried: 300, expired: 1100 });
  assert.equal((await ledger.balance("u1")).buckets.subscription, 600);
  await assertAudit(ledger);
});

test("a renewal needs an idempotency key: a repeated webhook issues the monthly norm once", async () => {
  const { clock, ledger } = await setup();
  const renew = (key?: string) =>
    ledger.renewSubscription({ userId: "u1", monthlyNorm: 500, periodEnd: clock.now + 30 * DAY, source: "creator:nov", idempotencyKey: key as string });
  await assert.rejects(renew(undefined), rejects("invalid_request"));
  await assert.rejects(renew(""), rejects("invalid_request"));
  await renew("inv-2026-11-0001");
  await renew("inv-2026-11-0001");
  assert.equal((await ledger.balance("u1")).buckets.subscription, 500);
  await assertAudit(ledger);
});

test("an early renewal closes the old grant: a job held before it refunds into the new period, never into a grant that is swept", async () => {
  const { clock, ledger } = await setup();
  const periodEnd = clock.now + 30 * DAY;
  const old = await ledger.grant({ userId: "u1", bucket: "subscription", amount: 700, expiresAt: periodEnd, source: "creator:oct" });
  const held = await ledger.reserve({ userId: "u1", amount: 60, jobId: "job-before-renewal" });
  const partly = await ledger.reserve({ userId: "u1", amount: 40, jobId: "job-captured-later" });
  clock.set(periodEnd - 5 * DAY); // upgrade or early renewal webhook, five days before the end
  const renew = await ledger.renewSubscription({ userId: "u1", monthlyNorm: 700, periodEnd: periodEnd + 30 * DAY, source: "creator:nov", idempotencyKey: "inv-nov" });
  assert.equal(renew.carried, 600);
  await ledger.refund({ reservationId: held.id, reason: "provider_error" });
  await ledger.capture({ reservationId: partly.id, amount: 10 });
  const b = await ledger.balance("u1");
  assert.equal(b.grants.length, 1, "everything sits in the new subscription grant");
  assert.equal(b.grants[0].id, renew.grantId);
  assert.notEqual(b.grants[0].id, old.grantId);
  assert.equal(b.available, 1300 + 60 + 30);
  clock.set(periodEnd + RENEWAL_WINDOW_MS + DAY);
  assert.deepEqual(await ledger.expireDue(), { grants: 0, credits: 0 }, "the returned credits are not swept with the old period");
  assert.equal((await ledger.balance("u1")).available, 1390);
  await assertAudit(ledger);
});

test("capture and refund keys are scoped per user: the same key on two users' reservations is two requests", async () => {
  const { clock, ledger } = await setup();
  for (const u of ["u1", "u2"]) await ledger.grant({ userId: u, bucket: "bonus", amount: 50, expiresAt: clock.now + DAY, source: "b" });
  const r1 = await ledger.reserve({ userId: "u1", amount: 10 });
  const r2 = await ledger.reserve({ userId: "u2", amount: 10 });
  await ledger.capture({ reservationId: r1.id, idempotencyKey: "job-done" });
  assert.equal((await ledger.capture({ reservationId: r2.id, idempotencyKey: "job-done" })).status, "captured");
  await ledger.refund({ reservationId: r1.id, reason: "flicker", idempotencyKey: "defect-1" });
  assert.equal((await ledger.refund({ reservationId: r2.id, reason: "flicker", idempotencyKey: "defect-1" })).status, "refunded");
  // Within one user a key still names one request.
  const r3 = await ledger.reserve({ userId: "u1", amount: 5 });
  await assert.rejects(ledger.capture({ reservationId: r3.id, idempotencyKey: "job-done" }), rejects("idempotency_conflict"));
  await assertAudit(ledger);
});

/** A database whose N-th write inside a transaction throws, like a crash mid-operation. */
function crashingAt(db: SqlDb, failAt: number): SqlDb {
  let n = 0;
  const wrap = (q: SqlDb): SqlDb => ({
    dialect: q.dialect,
    forUpdate: q.forUpdate,
    all: (sql, p) => q.all(sql, p),
    get: (sql, p) => q.get(sql, p),
    run: async (sql, p) => {
      if (++n === failAt) throw new Error("injected crash");
      return q.run(sql, p);
    },
    exec: (sql) => q.exec(sql),
    tx: (fn, opts) => q.tx((inner) => fn(wrap(inner)), opts),
    close: () => q.close(),
  });
  return { ...wrap(db), tx: (fn, opts) => db.tx((q) => fn(wrap(q)), opts) };
}

test("a crash at any write of any ledger operation leaves nothing half-applied", async () => {
  const { db, clock, ledger } = await setup();
  await ledger.grant({ userId: "u1", bucket: "bonus", amount: 40, expiresAt: clock.now + DAY, source: "b" });
  await ledger.grant({ userId: "u1", bucket: "subscription", amount: 50, expiresAt: clock.now + 10 * DAY, source: "s" });
  await ledger.grant({ userId: "u1", bucket: "pack", amount: 100_000, source: "p" });
  const held = async () => (await ledger.reserve({ userId: "u1", amount: 50 })).id;
  const captured = async () => {
    const id = await held();
    await ledger.capture({ reservationId: id, amount: 45 });
    return id;
  };
  const cases: Array<{ name: string; prepare: () => Promise<string | null>; run: (l: Ledger, id: string | null) => Promise<unknown> }> = [
    { name: "grant", prepare: async () => null, run: (l) => l.grant({ userId: "u1", bucket: "bonus", amount: 5, expiresAt: clock.now + DAY, source: "g" }) },
    { name: "reserve", prepare: async () => null, run: (l) => l.reserve({ userId: "u1", amount: 50 }) },
    { name: "capture (partial)", prepare: held, run: (l, id) => l.capture({ reservationId: id!, amount: 45 }) },
    { name: "release", prepare: held, run: (l, id) => l.refund({ reservationId: id!, reason: "provider_error" }) },
    { name: "refund after capture", prepare: captured, run: (l, id) => l.refund({ reservationId: id!, reason: "flicker" }) },
    { name: "renew", prepare: async () => null, run: (l) => l.renewSubscription({ userId: "u1", monthlyNorm: 30, periodEnd: clock.now + 30 * DAY, source: "renew", idempotencyKey: "inv-crash" }) },
  ];
  for (const c of cases) {
    let crashes = 0;
    let completed = false;
    for (let failAt = 1; failAt <= 80 && !completed; failAt++) {
      const id = await c.prepare();
      const before = await ledger.audit();
      const statusBefore = id ? (await ledger.getReservation(id)).status : null;
      try {
        await c.run(new Ledger(crashingAt(db, failAt), { now: clock.fn }), id);
        completed = true;
      } catch (e) {
        if ((e as Error).message !== "injected crash") throw e;
        crashes++;
        const after = await ledger.audit();
        assert.deepEqual(after.problems, [], `${c.name}: crash at write ${failAt}`);
        assert.deepEqual(after.totals, before.totals, `${c.name}: a crash at write ${failAt} changes no balance`);
        if (id) assert.equal((await ledger.getReservation(id)).status, statusBefore, `${c.name}: reservation state unchanged`);
      }
      if (id) await ledger.refund({ reservationId: id, reason: "cleanup" });
    }
    assert.ok(completed, `${c.name} eventually completes`);
    assert.ok(crashes >= 3, `${c.name}: the crash hit ${crashes} different writes`);
  }
  assert.deepEqual((await ledger.audit()).problems, []);
});

test("randomised: 600 mixed operations keep every invariant after each step", async () => {
  const { clock, ledger } = await setup();
  const rnd = prng(20261018);
  const users = ["a", "b", "c"];
  const open: string[] = [];
  const captured: string[] = [];
  const buckets: Bucket[] = ["bonus", "subscription", "pack"];
  let expectedMoves = 0;
  for (let i = 0; i < 600; i++) {
    const u = users[Math.floor(rnd() * users.length)];
    const op = rnd();
    try {
      if (op < 0.2) {
        const bucket = buckets[Math.floor(rnd() * 3)];
        await ledger.grant({
          userId: u,
          bucket,
          amount: 1 + Math.floor(rnd() * 300),
          expiresAt: bucket === "pack" ? null : clock.now + Math.floor(1 + rnd() * 20) * DAY,
          source: `r${i}`,
        });
      } else if (op < 0.55) {
        const r = await ledger.reserve({ userId: u, amount: 1 + Math.floor(rnd() * 120), idempotencyKey: rnd() < 0.3 ? `k${Math.floor(rnd() * 40)}` : undefined });
        if (r.status === "held" && !open.includes(r.id)) open.push(r.id);
      } else if (op < 0.75 && open.length) {
        const id = open.splice(Math.floor(rnd() * open.length), 1)[0];
        const res = await ledger.getReservation(id);
        const c = await ledger.capture({ reservationId: id, amount: Math.max(1, Math.floor(res.amount * rnd())) });
        if (rnd() < 0.5) await ledger.capture({ reservationId: id, amount: c.captured }); // replay
        captured.push(id);
      } else if (op < 0.85 && open.length) {
        await ledger.refund({ reservationId: open.splice(Math.floor(rnd() * open.length), 1)[0], reason: "provider_error" });
      } else if (op < 0.92 && captured.length) {
        await ledger.refund({ reservationId: captured.splice(Math.floor(rnd() * captured.length), 1)[0], reason: "flicker" });
      } else {
        clock.advance(Math.floor(rnd() * 3 * DAY));
        await ledger.expireDue();
      }
      expectedMoves++;
    } catch (e) {
      if (!(e instanceof LedgerError) || !["insufficient_credits", "idempotency_conflict"].includes(e.code)) throw e;
    }
    const a = await ledger.audit();
    assert.deepEqual(a.problems, [], `after step ${i}`);
  }
  assert.ok(expectedMoves > 400);
});
