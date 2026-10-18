/**
 * R1.1 / R1.7 (Obsidian «23 Пользователи из России» §3.2, §3.8): GET /api/region answers where a request comes from by
 * IP only — country, region, profile std | ru_by | closed — signed with the licence key, and never keeps the IP: not in
 * the answer, the token, the log or the database. The default display currency follows the place, never the language:
 * a Russian interface in Tashkent sees sums or dollars, never rubles.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { REGION_TOKEN_AUDIENCE, REGION_TOKEN_TTL_S, REGION_TOKEN_TYP } from "../server/domain/regions.ts";
import { resetGeoCache } from "../server/lib/geo.ts";
import { createLogger } from "../server/lib/log.ts";
import { CURRENCIES, defaultCurrencyForLocale } from "../src/config/plans.ts";
import type { RegionResponse } from "../src/shared/api-types.ts";
import { createHarness, type Harness } from "./helpers.ts";
import { buildMmdb, type MmdbValue } from "./mmdb-writer.ts";

const GEO: Array<{ network: string; data: MmdbValue }> = [
  { network: "1.2.3.0/24", data: { country: { iso_code: "RU" } } },
  { network: "77.0.0.0/8", data: { country: { iso_code: "BY" } } },
  { network: "9.9.9.0/24", data: { country: { iso_code: "UA" }, subdivisions: [{ iso_code: "43", names: { en: "Crimea" } }] } },
  { network: "31.0.0.0/8", data: { country: { iso_code: "KZ" } } },
  { network: "5.6.0.0/16", data: { country: { iso_code: "UZ" } } },
  { network: "2.176.0.0/12", data: { country: { iso_code: "IR" } } },
  { network: "2a02:f0::/32", data: { country: { iso_code: "RU" } } },
];
const IPS = { crimea: "9.9.9.9", ru: "1.2.3.4", ru6: "2a02:f0::77", by: "77.88.8.8", kz: "31.13.64.1", uz: "5.6.7.8", ir: "2.176.1.1", unknown: "8.8.4.4" };

function geoFile(): { file: string; done: () => void } {
  resetGeoCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-region-"));
  const file = path.join(dir, "dbip-country-lite.mmdb");
  fs.writeFileSync(file, buildMmdb(GEO));
  return { file, done: () => (resetGeoCache(), fs.rmSync(dir, { recursive: true, force: true })) };
}

const region = (h: Harness, ip: string) => h.json<RegionResponse>("/api/region", { headers: { "x-forwarded-for": ip } });

/** Every value of every table, as text. */
function dbText(h: Harness): string {
  const tables = h.deps.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
  return tables.map((t) => JSON.stringify(h.deps.db.prepare(`SELECT * FROM "${t.name}"`).all())).join("\n");
}

test("GET /api/region: Crimea → closed, a Russian IP → ru_by, Kazakhstan → std; signed; no IP in the answer, the log or the database", async () => {
  const geo = geoFile();
  try {
    const h = await createHarness({ GEO_DB_PATH: geo.file, TRUST_PROXY: "1" });
    const logs: string[] = [];
    h.deps.log = createLogger("debug", (l) => logs.push(l));
    const bodies: string[] = [];
    const ask = async (ip: string) => {
      const r = await region(h, ip);
      assert.equal(r.status, 200, ip);
      assert.equal(r.res.headers.get("cache-control"), "no-store");
      bodies.push(JSON.stringify(r.body));
      const { token, ...answer } = r.body;
      return { answer, token };
    };

    assert.deepEqual((await ask(IPS.crimea)).answer, { country: "UA", region: "UA-43", profile: "closed", source: "ip" });
    assert.deepEqual((await ask(IPS.ru)).answer, { country: "RU", profile: "ru_by", source: "ip" });
    assert.deepEqual((await ask(IPS.ru6)).answer, { country: "RU", profile: "ru_by", source: "ip" }, "IPv6");
    assert.deepEqual((await ask(IPS.by)).answer, { country: "BY", profile: "ru_by", source: "ip" });
    assert.deepEqual((await ask(IPS.kz)).answer, { country: "KZ", profile: "std", source: "ip" });
    assert.deepEqual((await ask(IPS.ir)).answer, { country: "IR", profile: "closed", source: "ip" });
    const uz = await ask(IPS.uz);
    assert.deepEqual(uz.answer, { country: "UZ", profile: "std", source: "ip" });
    assert.deepEqual((await ask(IPS.unknown)).answer, { country: null, profile: "std", source: "none" });
    // a client cannot claim a place: its own geo headers are not trusted
    const claimed = await h.json<RegionResponse>("/api/region", { headers: { "x-forwarded-for": IPS.kz, "x-gargona-geo-country": "RU" } });
    assert.equal(claimed.body.profile, "std");

    // the token: the same answer, EdDSA with the licence key, typ region+jwt, aud gargona-app, 7 days
    assert.equal(decodeProtectedHeader(uz.token).typ, REGION_TOKEN_TYP);
    assert.equal(decodeProtectedHeader(uz.token).kid, h.deps.licenceKeys.kid);
    const { payload } = await jwtVerify(uz.token, h.deps.licenceKeys.publicKey, {
      audience: REGION_TOKEN_AUDIENCE,
      issuer: h.deps.config.publicOrigin,
      typ: REGION_TOKEN_TYP,
      currentDate: new Date(h.clock.now),
    });
    assert.equal(payload.exp! - payload.iat!, REGION_TOKEN_TTL_S);
    assert.equal(REGION_TOKEN_TTL_S, 7 * 86_400);
    assert.deepEqual({ country: payload.country, profile: payload.profile, source: payload.source }, uz.answer);

    // the IP is looked up and forgotten
    const everything = [logs.join("\n"), dbText(h), bodies.join("\n"), ...bodies.map((b) => Buffer.from((JSON.parse(b) as RegionResponse).token.split(".")[1], "base64url").toString())].join("\n");
    for (const ip of Object.values(IPS)) assert.ok(!everything.includes(ip), `${ip} is nowhere`);
    const limiterKeys = [...((h.deps.limiter as unknown as { buckets: Map<string, unknown> }).buckets?.keys() ?? [])].join("\n");
    for (const ip of Object.values(IPS)) assert.ok(!limiterKeys.includes(ip), `${ip} is not even a rate-limit key`);
  } finally {
    geo.done();
  }
});

test("GET /api/region is not in Caddy's access log either; nor is the desktop link's one-time code (in the path)", () => {
  const caddy = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "Caddyfile"), "utf8");
  assert.match(caddy, /^\tlog_skip \/api\/region\r?$/m);
  assert.match(caddy, /^\tlog_skip \/h\/\*\r?$/m);
  assert.match(caddy, /^\tlog_skip \/api\/handoff\/\*\r?$/m);
});

test("GET /api/region without a geo database: nothing known, std, source none", async () => {
  resetGeoCache();
  const h = await createHarness({ TRUST_PROXY: "1" });
  const r = await region(h, IPS.ru);
  assert.equal(r.status, 200);
  assert.deepEqual({ ...r.body, token: undefined }, { country: null, profile: "std", source: "none", token: undefined });
});

test("R1.7: the default currency follows the profile and the country, never the language; never rubles", () => {
  // a Russian interface in Tashkent sees sums (dollars are the only other choice); in Almaty, dollars
  assert.equal(defaultCurrencyForLocale("ru", { country: "UZ", profile: "std" }), "UZS");
  assert.equal(defaultCurrencyForLocale("ru", { country: "KZ", profile: "std" }), "USD");
  assert.equal(defaultCurrencyForLocale("en", { country: "UZ" }), "UZS");
  assert.equal(defaultCurrencyForLocale("uz", { country: "KR" }), "USD");
  assert.equal(defaultCurrencyForLocale("uz", { country: "RU", profile: "ru_by" }), "USD");
  assert.equal(defaultCurrencyForLocale("ru", { profile: "ru_by" }), "USD");
  assert.equal(defaultCurrencyForLocale("ru", { country: "UZ", profile: "closed" }), "USD");
  // nothing known: an Uzbek interface sees sums, every other dollars
  assert.equal(defaultCurrencyForLocale("ru"), "USD");
  assert.equal(defaultCurrencyForLocale("uz"), "UZS");
  for (const locale of ["ru", "ru-RU", "uz", "uz-Cyrl", "en", "be", "kk"]) {
    for (const country of [null, "RU", "BY", "UZ", "KZ", "UA", "US"]) {
      for (const profile of [null, "std", "ru_by", "closed"] as const) {
        const c = defaultCurrencyForLocale(locale, { country, profile });
        assert.ok((CURRENCIES as readonly string[]).includes(c) && (c as string) !== "RUB", `${locale} ${country} ${profile} → ${c}`);
      }
    }
  }
  assert.ok(!(CURRENCIES as readonly string[]).includes("RUB"), "no rubles before gate R");
});

test("R1.7 at the checkout: a member with a Russian interface in Tashkent pays in sums by default, in Almaty in dollars", async () => {
  const geo = geoFile();
  try {
    const h = await createHarness({ GEO_DB_PATH: geo.file, TRUST_PROXY: "1" });
    await h.login({ as: "m", telegramId: "100000951" });
    const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000951'").get() as { user_id: number }).user_id;
    h.deps.db.prepare("UPDATE users SET locale = 'ru', declared_country = NULL WHERE id = ?").run(id);
    const checkout = async (ip: string) => {
      const r = await h.json("/api/checkout/mock", { method: "POST", as: "m", headers: { "x-forwarded-for": ip }, json: { plan: "pro_month" } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return (h.deps.db.prepare("SELECT currency FROM checkouts WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(id) as { currency: string }).currency;
    };
    assert.equal(await checkout(IPS.uz), "UZS");
    assert.equal(await checkout(IPS.kz), "USD");
    // the declared country wins over the IP (a traveller from Tashkent in Almaty)
    h.deps.db.prepare("UPDATE users SET declared_country = 'UZ' WHERE id = ?").run(id);
    assert.equal(await checkout(IPS.kz), "UZS");
    // the member's profile reaches the cabinet (useCurrency reads it)
    assert.equal((await h.json("/api/me", { as: "m" })).body.user.regionProfile, "std");
  } finally {
    geo.done();
  }
});
