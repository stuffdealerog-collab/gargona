/**
 * К2 v0: the credit journal (Obsidian «24 Кабинет» §2.5, К2 criteria 1–2; contract §4 of gateway/src/site/contract.ts;
 * server/domain/credit-lines.ts): the gateway's ledger lines are taken idempotently by id, the cabinet's totals are
 * exactly the sums of what came in, refunds are rows of their own, the CSV columns are pinned, and every credit that
 * comes in is labelled with one of the four ways — there is no fifth.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { accrualOf, CREDIT_ACCRUALS, CREDIT_BUCKETS, CREDIT_CSV_COLUMNS, CREDIT_LINE_KINDS } from "../server/domain/credit-lines.ts";
import { createLogger } from "../server/lib/log.ts";
import "../src/i18n/all.ts";
import { createTranslator } from "../src/i18n/dicts.ts";
import { lineJob, lineModel, linePrice, lineWhat, signedCredits } from "../src/pages/app/credits-model.ts";
import type { CreditJournalResponse, CreditLineView } from "../src/shared/api-types.ts";
import { createHarness, T0, type Harness } from "./helpers.ts";

const GW = "gw-revocations-token-0123456789abcdef0123";
const AUTH = { authorization: `Bearer ${GW}` };

const push = (h: Harness, lines: unknown[], headers: Record<string, string> = AUTH, v = 1) =>
  h.req("/api/license/ledger-lines", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ v, lines }) });
const userIdOf = (h: Harness, tg: string) => (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
const lineCount = (h: Harness) => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM credit_lines").get() as { n: number }).n;

interface Line {
  id: string;
  userId: string;
  at: number;
  kind: string;
  credits: number;
  bucket: string;
  jobId?: string;
  model?: string;
  wholesaleUsd?: number;
  ourUsd?: number;
  source?: string;
}

async function setup() {
  const h = await createHarness({ GATEWAY_REVOCATIONS_TOKEN: GW, ALERT_EMAIL: "alerts@example.com" });
  await h.login({ as: "a", telegramId: "100000701" });
  await h.login({ as: "b", telegramId: "100000702" });
  const a = userIdOf(h, "100000701");
  const b = userIdOf(h, "100000702");
  // the site's own bonus grants the gateway took: a Founders seat (a payment) and a code of an owner's batch
  const grant = h.deps.db.prepare("INSERT INTO credit_grants (user_id, credits, bucket, source, created_at, expires_at, synced_at) VALUES (?, ?, 'bonus', ?, ?, ?, ?)");
  grant.run(a, 1000, "founders:1", T0, T0 + 365 * 86_400_000, T0);
  grant.run(a, 200, "grant:5", T0, T0 + 90 * 86_400_000, T0);
  const A = String(a);
  const lines: Line[] = [
    { id: "t01:grant:bonus", userId: A, at: T0 + 1_000, kind: "grant", credits: 1000, bucket: "bonus" },
    { id: "t02:grant:bonus", userId: A, at: T0 + 2_000, kind: "grant", credits: 200, bucket: "bonus" },
    { id: "t03:renew:subscription", userId: A, at: T0 + 3_000, kind: "renew", credits: 600, bucket: "subscription" },
    { id: "t04:grant:pack", userId: A, at: T0 + 4_000, kind: "grant", credits: 1000, bucket: "pack", source: "payment:pack_1000" },
    { id: "t05:grant:bonus", userId: A, at: T0 + 5_000, kind: "grant", credits: 50, bucket: "bonus", source: "site:invite:3" },
    { id: "t06:grant:bonus", userId: A, at: T0 + 6_000, kind: "grant", credits: 30, bucket: "bonus", source: "admin:owner" },
    // a Kling job: 65 credits from the bonus bucket, wholesale $0.42 — then refunded as defective
    { id: "t07:charge:bonus", userId: A, at: T0 + 7_000, kind: "charge", credits: -65, bucket: "bonus", jobId: "job_kling_0001", model: "kling-3.0", wholesaleUsd: 0.42, ourUsd: 0.65 },
    { id: "t08:refund:bonus", userId: A, at: T0 + 8_000, kind: "refund", credits: 65, bucket: "bonus", jobId: "job_kling_0001", model: "kling-3.0", ourUsd: 0.65 },
    // our own model: no wholesale price; split over two buckets
    { id: "t09:charge:bonus", userId: A, at: T0 + 9_000, kind: "charge", credits: -3, bucket: "bonus", jobId: "job_own_0002", model: "=HYPERLINK(\"x\")", ourUsd: 0.03 },
    { id: "t09:charge:subscription", userId: A, at: T0 + 9_000, kind: "charge", credits: -5, bucket: "subscription", jobId: "job_own_0002", model: "=HYPERLINK(\"x\")", ourUsd: 0.05 },
    { id: "t10:charge:subscription", userId: A, at: T0 + 10_000, kind: "charge", credits: -12, bucket: "subscription", jobId: "task_brain_7", model: "brain", ourUsd: 0.12 },
    { id: "t11:expire:bonus", userId: A, at: T0 + 11_000, kind: "expire", credits: -20, bucket: "bonus" },
    { id: "t12:revoke:bonus", userId: A, at: T0 + 12_000, kind: "revoke", credits: -10, bucket: "bonus" },
    { id: "t13:grant:bonus", userId: String(b), at: T0 + 13_000, kind: "grant", credits: 77, bucket: "bonus" },
    // the gateway's static-token tester (GATEWAY_TOKENS "token=role:dev") and an id the site does not have: not site
    // accounts — dropped quietly (contract §4: 204, no alarm), without blocking the others
    { id: "t14:grant:bonus", userId: "dev", at: T0 + 14_000, kind: "grant", credits: 500, bucket: "bonus" },
    { id: "t15:charge:bonus", userId: "999999", at: T0 + 15_000, kind: "charge", credits: -5, bucket: "bonus", jobId: "job_x", model: "brain" },
  ];
  return { h, a, b, lines };
}

const sum = (ls: Line[], f: (l: Line) => boolean = () => true) => ls.filter(f).reduce((s, l) => s + l.credits, 0);

test("ledger lines: the gateway's bearer only; a malformed envelope is 400; the intake is idempotent by id", async () => {
  const { h, a, lines } = await setup();
  assert.equal((await push(h, lines, {})).status, 401);
  assert.equal((await push(h, lines, { authorization: "Bearer nope" })).status, 401);
  assert.equal((await push(h, lines, AUTH, 2)).status, 400);
  assert.equal((await h.req("/api/license/ledger-lines", { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{" })).status, 400);
  assert.equal((await push(h, Array.from({ length: 1001 }, (_, i) => ({ ...lines[0], id: `x${i}` })))).status, 400, "more than 1 000 lines");
  assert.equal(lineCount(h), 0);

  assert.equal((await push(h, lines)).status, 204);
  assert.equal(lineCount(h), lines.length - 2, "the lines of non-site users are dropped");
  await new Promise((r) => setImmediate(r));
  assert.ok(!h.mails.some((m) => /Журнал кредитов/.test(m.subject + m.text)), "dropping a static-token user's line is no alarm");
  // a lost 204, a second gateway process: the same lines again change nothing
  assert.equal((await push(h, lines)).status, 204);
  assert.equal((await push(h, [...lines].reverse())).status, 204);
  assert.equal(lineCount(h), lines.length - 2);

  // the same id with other content keeps the first and tells the owner; a malformed line is dropped, the rest stay
  const logs: string[] = [];
  h.deps.log = createLogger("debug", (l) => logs.push(l));
  const before = (await h.json<CreditJournalResponse>("/api/me/credits", { as: "a" })).body.totals;
  const res = await push(h, [
    { ...lines[0], credits: 5000 },
    { id: "t20:charge:bonus", userId: String(a), at: T0 + 20_000, kind: "charge", credits: 5, bucket: "bonus" }, // wrong sign
    { id: "t21:grant:gold", userId: String(a), at: T0 + 21_000, kind: "grant", credits: 5, bucket: "gold" },
    { id: "t22:grant:bonus", userId: String(a), at: T0 + 22_000, kind: "grant", credits: 7, bucket: "bonus", wholesaleUsd: -1 },
    { id: "t23:renew:subscription", userId: String(a), at: T0 + 23_000, kind: "renew", credits: 600, bucket: "subscription" },
    { id: "t24:grant:bonus", userId: "not a ref!", at: T0 + 24_000, kind: "grant", credits: 5, bucket: "bonus" }, // not a USER_REF
  ]);
  assert.equal(res.status, 204);
  assert.equal(lineCount(h), lines.length - 1, "only the good new line is added");
  await new Promise((r) => setImmediate(r));
  assert.equal(h.mails.filter((m) => /Журнал кредитов/.test(m.subject + m.text)).length, 1, "one alarm for the push");
  assert.ok(logs.some((l) => l.includes("ledger lines refused") && l.includes('"malformed":4') && l.includes('"conflicts":1')), logs.join("\n"));
  const after = (await h.json<CreditJournalResponse>("/api/me/credits", { as: "a" })).body.totals;
  assert.equal(after.credits, before.credits + 600, "the conflicting copy did not replace the first");
});

test("the cabinet's totals equal the intake; refunds are rows of their own; the four ways are labelled", async () => {
  const { h, a, b, lines } = await setup();
  assert.equal((await push(h, lines)).status, 204);
  const mine = lines.filter((l) => l.userId === String(a));

  assert.equal((await h.req("/api/me/credits")).status, 401);
  const r = await h.json<CreditJournalResponse>("/api/me/credits?limit=200", { as: "a" });
  assert.equal(r.status, 200);
  const { totals } = r.body;
  assert.equal(totals.lines, mine.length);
  assert.equal(totals.credits, sum(mine));
  for (const bucket of CREDIT_BUCKETS) assert.equal(totals.byBucket[bucket], sum(mine, (l) => l.bucket === bucket), bucket);
  for (const kind of CREDIT_LINE_KINDS) assert.equal(totals.byKind[kind], sum(mine, (l) => l.kind === kind), kind);
  assert.deepEqual(totals.byAccrual, { payment: 1000 + 600 + 1000, owner: 200 + 30, refund: 65, invite: 50 });
  assert.deepEqual(totals.usd, { wholesale: 0.42, charged: 0.85, refunded: 0.65 });

  // newest first; the matched site grants and the explicit sources
  const byId = new Map(r.body.lines.map((l) => [l.id, l]));
  assert.deepEqual(r.body.lines.map((l) => l.id), [...mine].sort((x, y) => y.at - x.at || (y.id < x.id ? -1 : 1)).map((l) => l.id));
  assert.equal(byId.get("t01:grant:bonus")!.accrual, "payment", "the Founders bonus (founders:1) is a payment");
  assert.equal(byId.get("t02:grant:bonus")!.accrual, "owner", "a code of the owner's batch (grant:5)");
  assert.equal(byId.get("t03:renew:subscription")!.accrual, "payment");
  assert.equal(byId.get("t04:grant:pack")!.accrual, "payment");
  assert.equal(byId.get("t05:grant:bonus")!.accrual, "invite");
  assert.equal(byId.get("t06:grant:bonus")!.accrual, "owner");
  for (const id of ["t07:charge:bonus", "t11:expire:bonus", "t12:revoke:bonus"]) assert.equal(byId.get(id)!.accrual, null, id);
  const grants = h.deps.db.prepare("SELECT id, site_grant_id FROM credit_lines WHERE site_grant_id IS NOT NULL ORDER BY id").all() as Array<{ id: string; site_grant_id: number }>;
  assert.deepEqual(grants.map((g) => g.id), ["t01:grant:bonus", "t02:grant:bonus"]);

  // «оптом / у нас» and the refund as its own row pointing at the charge
  assert.deepEqual(byId.get("t07:charge:bonus"), {
    id: "t07:charge:bonus", at: T0 + 7_000, kind: "charge", credits: -65, bucket: "bonus", accrual: null,
    jobId: "job_kling_0001", model: "kling-3.0", wholesaleUsd: 0.42, ourUsd: 0.65, refundOf: null,
  });
  assert.equal(byId.get("t08:refund:bonus")!.refundOf, "t07:charge:bonus");
  assert.equal(byId.get("t08:refund:bonus")!.credits, 65);

  // the other member sees only theirs
  const other = await h.json<CreditJournalResponse>("/api/me/credits", { as: "b" });
  assert.deepEqual(other.body.lines.map((l) => l.id), ["t13:grant:bonus"]);
  assert.equal(other.body.totals.credits, 77);
  assert.equal(other.body.totals.byAccrual.owner, 77, "a bonus grant with no site row and no source was made on the gateway: the owner's");
  void b;

  // pages by cursor cover every line once; filters narrow the lines, never the totals
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: { body: CreditJournalResponse } = await h.json<CreditJournalResponse>(`/api/me/credits?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { as: "a" });
    assert.ok(page.body.lines.length <= 4);
    seen.push(...page.body.lines.map((l) => l.id));
    cursor = page.body.next;
  } while (cursor);
  assert.deepEqual(seen, r.body.lines.map((l) => l.id));
  const charges = await h.json<CreditJournalResponse>("/api/me/credits?kind=charge", { as: "a" });
  assert.deepEqual(new Set(charges.body.lines.map((l) => l.kind)), new Set(["charge"]));
  assert.equal(charges.body.totals.credits, totals.credits);
  assert.equal((await h.json("/api/me/credits?model=brain", { as: "a" })).body.lines.length, 1);
  for (const q of ["kind=gift", "bucket=gold", "cursor=nonsense"]) assert.equal((await h.json(`/api/me/credits?${q}`, { as: "a" })).status, 400, q);
});

test("the CSV: pinned columns, every line oldest first, totals equal the intake, formulas neutralised", async () => {
  const { h, a, lines } = await setup();
  assert.equal((await push(h, lines)).status, 204);
  const mine = lines.filter((l) => l.userId === String(a));
  assert.deepEqual([...CREDIT_CSV_COLUMNS], ["id", "date_utc", "kind", "accrual", "bucket", "credits", "model", "job_id", "wholesale_usd", "our_usd", "refund_of"]);
  assert.equal((await h.req("/api/me/credits.csv")).status, 401);
  const res = await h.req("/api/me/credits.csv", { as: "a" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^text\/csv; charset=utf-8/);
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="gargona-credits-2026-10-11\.csv"$/);
  const text = Buffer.from(await res.arrayBuffer()).toString("utf8"); // res.text() would drop the BOM
  assert.ok(text.startsWith("﻿id,date_utc,kind,accrual,bucket,credits,model,job_id,wholesale_usd,our_usd,refund_of\r\n"));
  const rows = text.slice(1).trimEnd().split("\r\n").slice(1);
  assert.equal(rows.length, mine.length);
  assert.equal(rows[0], `t01:grant:bonus,${new Date(T0 + 1_000).toISOString()},grant,payment,bonus,1000,,,,,`);
  assert.ok(rows.includes(`t07:charge:bonus,${new Date(T0 + 7_000).toISOString()},charge,,bonus,-65,kling-3.0,job_kling_0001,0.420000,0.65,`));
  assert.ok(rows.includes(`t08:refund:bonus,${new Date(T0 + 8_000).toISOString()},refund,refund,bonus,65,kling-3.0,job_kling_0001,,0.65,t07:charge:bonus`));
  assert.ok(rows.some((r) => r.includes(`"'=HYPERLINK(""x"")"`)), "a model that looks like a formula is quoted and prefixed");
  const credits = rows.map((r) => Number(r.split(",")[5]));
  const totals = (await h.json<CreditJournalResponse>("/api/me/credits", { as: "a" })).body.totals;
  assert.equal(credits.reduce((s, n) => s + n, 0), totals.credits);
  assert.equal(totals.credits, sum(mine));
});

test("credits come in four ways and no other: every positive kind and bucket maps to one of them, spending to none", () => {
  const sources = [null, "site:founders:1", "site:grant:9", "admin:owner", "site:invite:2", "payment:pack", "owner-local:daily", "something:else"];
  for (const kind of CREDIT_LINE_KINDS) {
    for (const bucket of CREDIT_BUCKETS) {
      for (const source of sources) {
        const a = accrualOf(kind, bucket, source);
        if (kind === "charge" || kind === "expire" || kind === "revoke") assert.equal(a, null, `${kind} ${bucket} ${source}`);
        else assert.ok(a !== null && CREDIT_ACCRUALS.includes(a), `${kind} ${bucket} ${source} → ${a}`);
      }
    }
  }
  assert.equal(accrualOf("refund", "pack", "site:founders:1"), "refund");
  assert.equal(accrualOf("grant", "bonus", "site:founders:4"), "payment");
  assert.equal(accrualOf("grant", "bonus", "site:grant:4"), "owner");
  assert.equal(accrualOf("grant", "bonus", "site:invite:4"), "invite");
  assert.equal(accrualOf("renew", "subscription", null), "payment");
  // what the owner gives is not a purchase, once the line says so (contract v1 §4 source on renew lines: stream 6)
  assert.equal(accrualOf("renew", "subscription", "site:key:12"), "owner");
  assert.equal(accrualOf("renew", "subscription", "admin:owner"), "owner");
  assert.equal(accrualOf("grant", "subscription", "site:grant:3"), "owner");
  assert.equal(accrualOf("renew", "subscription", "payment:pay_1"), "payment");
});

test("the journal's cells in ru, uz and en: «оптом / у нас», the refund row, the labels, signs", () => {
  const charge: CreditLineView = { id: "t07", at: T0, kind: "charge", credits: -65, bucket: "bonus", accrual: null, jobId: "job_kling_0001", model: "kling-3.0", wholesaleUsd: 0.42, ourUsd: 0.65, refundOf: null };
  const refund: CreditLineView = { ...charge, id: "t08", kind: "refund", credits: 65, accrual: "refund", wholesaleUsd: null, refundOf: "t07" };
  const own: CreditLineView = { ...charge, id: "t09", credits: -8, model: "brain", wholesaleUsd: null, ourUsd: 0.08 };
  const grant: CreditLineView = { ...charge, id: "t01", kind: "grant", credits: 1000, accrual: "payment", jobId: null, model: null, wholesaleUsd: null, ourUsd: null };
  const ru = createTranslator("ru");
  const plain = (s: string | null) => (s ?? "").replace(/ /g, " ");
  assert.equal(plain(linePrice(charge, ru.t, ru.fmt)), plain(`оптом ${ru.fmt.money(42, "USD")} · у нас 65 кр. (≈ ${ru.fmt.money(65, "USD")})`));
  assert.equal(plain(linePrice(own, ru.t, ru.fmt)), plain(`у нас 8 кр. (≈ ${ru.fmt.money(8, "USD")})`));
  assert.equal(linePrice(grant, ru.t, ru.fmt), null);
  assert.equal(plain(lineJob(refund, ru.t)), "возврат списания за задачу …ing_0001");
  assert.equal(lineModel(own, ru.t), "облачный мозг");
  assert.equal(signedCredits(-65, ru.fmt), "−65");
  assert.equal(signedCredits(0, ru.fmt), "0");
  assert.equal(plain(signedCredits(1000, ru.fmt)), "+1 000");
  for (const locale of ["ru", "uz", "en"] as const) {
    const { t, fmt } = createTranslator(locale);
    for (const l of [charge, refund, own, grant, { ...charge, kind: "expire" as const, credits: -1 }, { ...grant, accrual: "invite" as const }, { ...grant, accrual: "owner" as const }]) {
      for (const s of [lineWhat(l, t), lineJob(l, t), lineModel(l, t), linePrice(l, t, fmt)]) {
        if (s == null) continue;
        assert.doesNotMatch(s, /member\.credits\.|\{(?:job|wholesale|credits|ours)\}/, `${locale}: ${s}`);
      }
    }
  }
});
