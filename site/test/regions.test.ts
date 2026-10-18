/**
 * R0.4 checkout rules beyond the site's own checkout (review of 18.10): the IP country from a local MaxMind DB file
 * (DB-IP Lite; the stock Caddy sets no geo headers), Stars invoices inside Telegram, and the region lists kept in
 * step with the gateway's registry.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ANTHROPIC_EXCLUDED_REGIONS, ANTHROPIC_SERVED, ANTHROPIC_SNAPSHOT, anthropicServes, CLOSED_COUNTRIES, CLOSED_REGIONS } from "../server/domain/regions.ts";
import { resetGeoCache } from "../server/lib/geo.ts";
import { MmdbError, MmdbReader } from "../server/lib/mmdb.ts";
import { createHarness, ownerHarness } from "./helpers.ts";
import { buildMmdb, type MmdbValue } from "./mmdb-writer.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY = path.resolve(ROOT, "..", "gateway", "registry");

const GEO: Array<{ network: string; data: MmdbValue }> = [
  { network: "1.2.3.0/24", data: { continent: { code: "EU" }, country: { iso_code: "RU", names: { en: "Russia" } } } },
  { network: "5.6.0.0/16", data: { country: { iso_code: "UZ", names: { en: "Uzbekistan" } } } },
  { network: "9.9.9.0/24", data: { country: { iso_code: "UA" }, subdivisions: [{ iso_code: "43", names: { en: "Crimea" } }] } },
  { network: "77.0.0.0/8", data: { country: { iso_code: "BY", is_in_european_union: false } } },
  { network: "2a00:1::/32", data: { country: { iso_code: "BY" } } },
  { network: "2a02:f0::/32", data: { country: { iso_code: "UZ" } } },
];

test("the MaxMind DB reader: every record size, IPv4 under ::/96, IPv4-mapped and IPv6 addresses, pointers; a broken file is refused", () => {
  for (const recordSize of [24, 28, 32] as const) {
    const db = new MmdbReader(buildMmdb(GEO, { recordSize }));
    assert.equal(db.metadata.record_size, recordSize);
    assert.equal(db.metadata.ip_version, 6);
    const iso = (ip: string) => ((db.lookup(ip) as { country?: { iso_code?: string } } | null)?.country?.iso_code ?? null);
    assert.equal(iso("1.2.3.4"), "RU", `${recordSize}`);
    assert.equal(iso("1.2.4.4"), null);
    assert.equal(iso("5.6.200.1"), "UZ");
    assert.equal(iso("77.88.8.8"), "BY");
    assert.equal(iso("::ffff:1.2.3.250"), "RU");
    assert.equal(iso("2a00:1:abcd::5"), "BY");
    assert.equal(iso("2a02:f0::1"), "UZ");
    assert.equal(iso("2001:db8::1"), null);
    assert.equal(iso("not an ip"), null);
    const crimea = db.lookup("9.9.9.9") as { subdivisions: Array<{ iso_code: string; names: { en: string } }> };
    assert.deepEqual(crimea.subdivisions[0], { iso_code: "43", names: { en: "Crimea" } });
    assert.equal((db.lookup("77.1.1.1") as { country: { is_in_european_union: boolean } }).country.is_in_european_union, false);
  }
  assert.throws(() => new MmdbReader(Buffer.from("<html>not found</html>")), MmdbError);
  const good = buildMmdb(GEO);
  assert.throws(() => new MmdbReader(good.subarray(good.length - 200)), MmdbError, "the tree is cut off");
});

test("checkout rules by IP from the local geo database: Russia, Belarus and Crimea closed; the client's own headers count for nothing", async () => {
  resetGeoCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-geo-"));
  const file = path.join(dir, "dbip-country-lite.mmdb");
  fs.writeFileSync(file, buildMmdb(GEO));
  try {
    const h = await createHarness({ GEO_DB_PATH: file, TRUST_PROXY: "1" });
    await h.login({ as: "m", telegramId: "100000901" });
    h.deps.db.prepare("UPDATE users SET declared_country = 'UZ' WHERE id = (SELECT user_id FROM identities WHERE provider_uid = '100000901')").run();
    const co = (ip: string, headers: Record<string, string> = {}) =>
      h.json("/api/checkout/mock", { method: "POST", as: "m", headers: { "x-forwarded-for": ip, ...headers }, json: { plan: "pro_month", currency: "USD" } });
    assert.deepEqual((await co("1.2.3.4")).body, { error: "checkout_region", detail: "ip" });
    assert.equal((await co("77.88.8.8")).body.detail, "ip", "Belarus");
    assert.equal((await co("2a00:1::77")).body.detail, "ip", "Belarus over IPv6");
    assert.equal((await co("9.9.9.9")).body.detail, "ip", "Crimea (a subdivision with its code)");
    assert.equal((await co("5.6.7.8", { "x-gargona-geo-country": "RU" })).status, 200, "a client cannot claim a country: headers are not trusted");
    assert.equal((await co("8.8.8.8")).status, 200, "an address the database does not know");
    // the cloud warning (б) from the same lookup; the «Я не в России» request keeps the IP country
    const r = await h.json("/api/me/region-review", { method: "POST", as: "m", headers: { "x-forwarded-for": "5.6.7.8" } });
    assert.equal(r.status, 200);
    assert.equal((h.deps.db.prepare("SELECT ip_country FROM region_reviews WHERE id = ?").get(r.body.requestId) as { ip_country: string }).ip_country, "UZ");
    // a broken or missing file: the IP location is unknown, nothing breaks
    resetGeoCache();
    fs.writeFileSync(file, "garbage");
    assert.equal((await co("1.2.3.4")).status, 200);
    fs.rmSync(file);
    h.clock.advance(61_000);
    assert.equal((await co("1.2.3.4")).status, 200);
    // the monthly refresh is picked up without a restart
    fs.writeFileSync(file, buildMmdb(GEO));
    h.clock.advance(61_000);
    assert.equal((await co("1.2.3.4")).body.detail, "ip");
  } finally {
    resetGeoCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Stars inside Telegram follow R0.4: no invoice, and a refused pre-checkout, for a declared country or profile in Russia or Belarus", async () => {
  const h = await createHarness(
    { TELEGRAM_BOT_TOKEN: "123456:TEST", TELEGRAM_BOT_USERNAME: "gargona_test_bot", TELEGRAM_WEBHOOK_SECRET: "tg_secret_123", STARS_ENABLED: "1" },
    { telegram: true },
  );
  const from = { id: 515151, is_bot: false, first_name: "Test", language_code: "ru" };
  const update = (n: number, body: Record<string, unknown>) =>
    h.json("/api/telegram/webhook", { method: "POST", as: "tg", headers: { "x-telegram-bot-api-secret-token": "tg_secret_123" }, json: { update_id: n, ...body } });
  const buy = (n: number) => update(n, { message: { message_id: n, from, chat: { id: 515151, type: "private" }, date: 1, text: "/buy" } });
  await buy(1);
  const invoice = h.tgCalls.find((c) => c.method === "sendInvoice");
  assert.ok(invoice, "an invoice for an account without a Russian profile");
  const payload = String(invoice!.params.payload);
  const userId = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'telegram' AND provider_uid = '515151'").get() as { user_id: number }).user_id;
  h.deps.db.prepare("UPDATE users SET declared_country = 'RU' WHERE id = ?").run(userId);
  h.tgCalls.length = 0;
  await buy(2);
  assert.equal(h.tgCalls.filter((c) => c.method === "sendInvoice").length, 0, "no new invoice");
  assert.match(String(h.tgCalls.find((c) => c.method === "sendMessage")!.params.text), /Оплата из России и Беларуси пока недоступна/);
  // the invoice sent before the profile changed: refused at the last step, with text (з)
  const amount = (invoice!.params.prices as Array<{ amount: number }>)[0].amount;
  await update(3, { pre_checkout_query: { id: "pcq-ru", from, currency: "XTR", total_amount: amount, invoice_payload: payload } });
  const answer = h.tgCalls.at(-1)!;
  assert.equal(answer.method, "answerPreCheckoutQuery");
  assert.equal(answer.params.ok, false);
  assert.match(String(answer.params.error_message), /России и Беларуси/);
  // a profile in Russia or Belarus (no declared country) is refused the same way
  h.deps.db.prepare("UPDATE users SET declared_country = NULL, region_profile = 'ru_by' WHERE id = ?").run(userId);
  h.tgCalls.length = 0;
  await buy(4);
  assert.equal(h.tgCalls.filter((c) => c.method === "sendInvoice").length, 0);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'checkout.region_refused'").get() as { n: number }).n, 3);
});

test("«Я не в России — проверить»: the owner confirms the country (the checkout opens) or refuses, each with the passkey; a record that moved is refused", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const member = async (as: string, tg: string) => {
    await h.login({ as, telegramId: tg });
    const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
    h.deps.db.prepare("UPDATE users SET declared_country = 'RU', region_profile = 'ru_by' WHERE id = ?").run(id);
    const r = await h.json("/api/me/region-review", { method: "POST", as });
    return { id, review: r.body.requestId as number };
  };
  const checkout = (as: string) => h.json("/api/checkout/mock", { method: "POST", as, json: { plan: "pro_month", currency: "USD" } });
  const a = await member("a", "100000951");
  assert.equal((await checkout("a")).body.detail, "declared");
  // the owner sees the requests (support may read them too)
  const list = await h.json("/api/admin/region-reviews", { as: "admin" });
  assert.deepEqual(list.body.map((r: { id: number }) => r.id), [a.review]);
  // never a country where the checkout stays closed
  assert.equal((await h.json(`/api/admin/region-reviews/${a.review}/resolve`, { method: "POST", as: "admin", json: { outcome: "cleared", country: "BY" } })).body.error, "validation");
  const asked = await h.json(`/api/admin/region-reviews/${a.review}/resolve`, { method: "POST", as: "admin", json: { outcome: "cleared", country: "uz" } });
  assert.equal(asked.body.op.kind, "region.resolve");
  assert.deepEqual([asked.body.op.payload.country, asked.body.op.payload.declared, asked.body.op.payload.profile], ["UZ", "RU", "ru_by"], "the owner sees what changes");
  assert.equal((await checkout("a")).status, 403, "the request alone changes nothing");
  assert.equal((await h.confirm(asked.body)).status, 200);
  assert.deepEqual(h.deps.db.prepare("SELECT declared_country, region_profile FROM users WHERE id = ?").get(a.id), { declared_country: "UZ", region_profile: "std" });
  assert.equal((await checkout("a")).status, 200, "the checkout opens");
  assert.equal((h.deps.db.prepare("SELECT outcome FROM region_reviews WHERE id = ?").get(a.review) as { outcome: string }).outcome, "cleared:UZ");
  assert.equal((await h.json(`/api/admin/region-reviews/${a.review}/resolve`, { method: "POST", as: "admin", json: { outcome: "refused" } })).body.error, "op_invalid", "resolved once");
  // refused: the account stays as it was; a record that moved before the confirmation is refused
  const b = await member("b", "100000952");
  const refuse = await h.json(`/api/admin/region-reviews/${b.review}/resolve`, { method: "POST", as: "admin", json: { outcome: "refused" } });
  h.deps.db.prepare("UPDATE users SET region_profile = 'closed' WHERE id = ?").run(b.id);
  assert.equal((await h.confirm(refuse.body)).body.error, "op_invalid");
  h.deps.db.prepare("UPDATE users SET region_profile = 'ru_by' WHERE id = ?").run(b.id);
  const again = await h.json(`/api/admin/region-reviews/${b.review}/resolve`, { method: "POST", as: "admin", json: { outcome: "refused" } });
  assert.equal((await h.confirm(again.body)).status, 200);
  assert.equal((await checkout("b")).body.detail, "declared");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'region.review_resolved'").get());
});

test("R0.4: a country once declared closed keeps the checkout closed after the member changes it; only the owner's confirmed country reopens it; the profile (features) is untouched", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  await h.login({ as: "m", telegramId: "100000961" });
  const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000961'").get() as { user_id: number }).user_id;
  const checkout = () => h.json("/api/checkout/mock", { method: "POST", as: "m", json: { plan: "pro_month", currency: "USD" } });
  const declare = (country: string | null) => h.json("/api/me", { method: "PATCH", as: "m", json: { declaredCountry: country } });
  assert.equal((await declare("KZ")).status, 200);
  assert.equal((await checkout()).status, 200, "an open country opens it");
  assert.equal((await declare("RU")).status, 200);
  assert.equal((await checkout()).body.detail, "declared");
  // the member's own new answer does not reopen it, nor does clearing it
  assert.equal((await declare("UZ")).body.user.declaredCountry, "UZ");
  assert.equal((await checkout()).body.detail, "declared", "sticky until the owner's review");
  assert.equal((await declare(null)).status, 200);
  assert.equal((await checkout()).body.detail, "declared");
  assert.equal((h.deps.db.prepare("SELECT region_profile FROM users WHERE id = ?").get(id) as { region_profile: string }).region_profile, "std", "no feature gate moves");
  // «Я не в России — проверить» → the owner confirms the country with the passkey: the checkout opens
  const review = await h.json("/api/me/region-review", { method: "POST", as: "m" });
  const asked = await h.json(`/api/admin/region-reviews/${review.body.requestId}/resolve`, { method: "POST", as: "admin", json: { outcome: "cleared", country: "UZ" } });
  assert.equal((await h.confirm(asked.body)).status, 200);
  assert.equal((await checkout()).status, 200);
  assert.equal((h.deps.db.prepare("SELECT declared_closed_at FROM users WHERE id = ?").get(id) as { declared_closed_at: number | null }).declared_closed_at, null);
});

// ── the lists agree with the gateway's registry ──────────────────────────────────────────────────

interface Snapshot {
  id: string;
  mode: "allow" | "deny";
  countries: string[];
  excludedRegions: string[];
  excludedOccupiedRegions: string[];
}

function registry() {
  const groups = (JSON.parse(fs.readFileSync(path.join(GATEWAY, "groups.json"), "utf8")) as { groups: Record<string, { members: string[] }> }).groups;
  const expand = (list: string[]) => list.flatMap((x) => (x.startsWith("@") ? groups[x.slice(1)].members : [x]));
  const providers = (JSON.parse(fs.readFileSync(path.join(GATEWAY, "providers.json"), "utf8")) as { providers: Array<{ id: string; closesTerritory?: boolean; snapshots: string[] }> }).providers;
  const snapshot = (id: string): Snapshot => {
    const s = JSON.parse(fs.readFileSync(path.join(GATEWAY, "snapshots", `${id}.json`), "utf8")) as Snapshot;
    return { ...s, countries: expand(s.countries), excludedRegions: expand(s.excludedRegions ?? []), excludedOccupiedRegions: expand(s.excludedOccupiedRegions ?? []) };
  };
  const latest = (p: { snapshots: string[] }) => snapshot([...p.snapshots].sort().at(-1)!);
  return { providers, latest };
}

const sorted = (xs: readonly string[]) => [...new Set(xs)].sort();

test("the region lists follow the gateway registry: closed countries and regions, Anthropic's served countries", { skip: !fs.existsSync(GATEWAY) && "gateway/registry is not next to the site" }, () => {
  const { providers, latest } = registry();
  // closed (23 §2.1): the deny lists of the providers that close a territory — the embargo snapshot and RunPod
  const closing = providers.filter((p) => p.closesTerritory).map(latest);
  assert.ok(closing.length >= 2);
  assert.deepEqual(sorted(CLOSED_COUNTRIES), sorted(closing.filter((s) => s.mode === "deny").flatMap((s) => s.countries)));
  const always = sorted(closing.flatMap((s) => s.excludedRegions));
  const occupied = sorted(closing.flatMap((s) => s.excludedOccupiedRegions));
  for (const r of always) assert.ok((CLOSED_REGIONS as readonly string[]).includes(r), `${r} is closed everywhere on the gateway`);
  for (const r of CLOSED_REGIONS) assert.ok(always.includes(r) || occupied.includes(r), `${r} is closed on the gateway too (at least where occupied)`);
  // Anthropic: the served list and the excluded Ukrainian regions of the newest snapshot
  const anthropic = latest(providers.find((p) => p.id === "anthropic")!);
  assert.equal(anthropic.id, ANTHROPIC_SNAPSHOT, "the site copies the newest Anthropic snapshot");
  assert.equal(anthropic.mode, "allow");
  assert.deepEqual(sorted(ANTHROPIC_SERVED), sorted(anthropic.countries));
  assert.deepEqual(sorted(ANTHROPIC_EXCLUDED_REGIONS), sorted(anthropic.excludedRegions));
  // the places the review named, and a few served ones
  for (const c of ["AF", "VE", "MM", "CN", "HK", "MO", "RU", "BY", "CU", "IR", "KP", "SY"]) assert.equal(anthropicServes(c), false, c);
  for (const c of ["UZ", "KZ", "KG", "UA", "US", "DE"]) assert.equal(anthropicServes(c), true, c);
  assert.equal(anthropicServes("UA", "UA-43"), false, "Crimea");
  assert.equal(anthropicServes(null), null);
});
