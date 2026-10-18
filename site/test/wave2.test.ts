/**
 * «Тестеры, волна 2» (E19.3, 23.11; Obsidian «23» R0.5): the cloud-brain group of the beta. A beta batch with
 * cohort wave2 — std region, sign-in required — whose codes no account located in Russia or Belarus activates
 * (declared country, profile, our proxy's IP header); the tester's licence carries `cohort: "wave2"` for the cloud
 * side (gateway, cloud brain).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DICTS } from "../src/i18n/all.ts";
import { createTranslator } from "../src/i18n/dicts.ts";
import { ApiError, errorText } from "../src/lib/api.ts";
import { linkDevice, ownerHarness } from "./helpers.ts";

const wave2 = (count: number, extra: Record<string, unknown> = {}) => ({
  kind: "beta",
  plan: "pro_quarter",
  accessDays: 90,
  credits: 200,
  count,
  redeemWithinDays: 30,
  series: "Тестеры, волна 2",
  purpose: "tester",
  cohort: "wave2",
  ...extra,
});

const jwtPayload = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());

test("wave 2: beta, std, signed in; no RU/BY tester activates it; the licence carries the cohort", async () => {
  const h = await ownerHarness({ TRUST_GEO_HEADERS: "1" });
  // the batch rules
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: wave2(1, { region: "ru_by", credits: 0, identityRequired: false }) })).body.fields.cohort, "wave 2 has no testers located in Russia or Belarus (R0.5)");
  assert.match((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: wave2(1, { identityRequired: false }) })).body.fields.cohort, /sign-in/);
  assert.match((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: wave2(1, { kind: "licence", credits: 0 }) })).body.fields.cohort, /beta/);
  const issued = await h.signed("/api/admin/grants", { json: wave2(4) });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.op.payload.params.cohort, "wave2", "the owner sees the cohort before signing");
  const codes = issued.body.codes.map((c: { code: string }) => c.code) as string[];

  const redeem = (as: string, code: string, headers: Record<string, string> = {}) => h.json("/api/keys/redeem", { method: "POST", as, headers, json: { code } });
  // declared Russia
  await h.login({ as: "ru", telegramId: "100000401" });
  const ruId = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000401'").get() as { user_id: number }).user_id;
  h.deps.db.prepare("UPDATE users SET declared_country = 'RU' WHERE id = ?").run(ruId);
  assert.deepEqual((await redeem("ru", codes[0])).body, { error: "key_invalid", reason: "cohort_region" });
  // an IP in Belarus (our proxy's header)
  await h.login({ as: "by", telegramId: "100000402" });
  assert.equal((await redeem("by", codes[0], { "x-gargona-geo-country": "BY" })).body.reason, "cohort_region");
  // the site shows the cohort text, not the Hub's «подключение канала» one
  for (const locale of ["ru", "uz", "en"] as const) {
    const text = errorText(createTranslator(locale), new ApiError("key_invalid", 400, { reason: "cohort_region" }));
    assert.equal(text.replace(/\s/g, " "), String(DICTS[locale]["err.cohort_region"]).replace(/\s/g, " "), locale);
    assert.doesNotMatch(text, /канал|kanal|channel/i, locale);
  }
  // a tester in Uzbekistan
  await h.login({ as: "uz", telegramId: "100000403" });
  const ok = await redeem("uz", codes[0], { "x-gargona-geo-country": "UZ" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const token = await linkDevice(h, "PC-W2", "machine-wave2", "uz");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } });
  assert.equal(lic.status, 200);
  const claims = jwtPayload(lic.body.token);
  assert.equal(claims.cohort, "wave2");
  assert.equal(claims.region, "std");
  // a wave-1 tester has no cohort
  const w1 = await h.signed("/api/admin/grants", { json: wave2(1, { cohort: null, series: "Тестеры, волна 1" }) });
  await h.login({ as: "w1", telegramId: "100000404" });
  assert.equal((await redeem("w1", w1.body.codes[0].code)).status, 200);
  const t1 = await linkDevice(h, "PC-W1", "machine-wave1", "w1");
  assert.equal(jwtPayload((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${t1}` } })).body.token).cohort, null);
});
