import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANTHROPIC_SNAPSHOT, REGION_TEXTS, regionUnavailableText, routeAnthropic, UnavailableAltBrain } from "../src/region.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("region route (route_ok for Anthropic)", () => {
  it("served countries go to Anthropic", () => {
    for (const c of ["UZ", "KZ", "KG", "US", "DE", "TJ", "TR"]) assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: c }).ok, true, c);
    assert.equal(routeAnthropic({ declaredCountry: "uz", ipCountry: " kz " }).ok, true);
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-30" }).ok, true, "Kyiv");
  });

  it("an allow list: only countries on Anthropic's list pass, by both signals", () => {
    assert.deepEqual(routeAnthropic({ declaredCountry: "RU", ipCountry: "RU" }), { provider: "alt", ok: false, reason: "declared_country", snapshot: ANTHROPIC_SNAPSHOT.id });
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "RU" }).reason, "ip_country");
    assert.equal(routeAnthropic({ declaredCountry: "BY", ipCountry: "UZ" }).reason, "declared_country");
    // Not on the list, though no block list ever named them:
    for (const c of ["AF", "VE", "MM", "CN", "HK", "MO", "KP", "IR", "SY", "CU"]) {
      assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: c }).ok, false, c);
      assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: "UZ" }).ok, false, c);
    }
  });

  it("DB-IP pseudo-codes and garbage fail closed", () => {
    for (const c of ["ZZ", "XX", "A1", "A2", "EU", "AP", "O1", "Uzbekistan", "U", "U Z", "12"]) {
      const d = routeAnthropic({ declaredCountry: "UZ", ipCountry: c });
      assert.equal(d.ok, false, c);
      assert.ok(d.reason === "ip_country" || d.reason === "unknown_location", `${c}: ${d.reason}`);
      assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: "UZ" }).ok, false, c);
    }
  });

  it("excluded Ukrainian oblasts by IP or declaration; a Ukrainian IP without its oblast is unknown", () => {
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-43" }).reason, "ip_subdivision");
    assert.equal(routeAnthropic({ declaredCountry: "UA", declaredSubdivision: "UA-14", ipCountry: "UA", ipSubdivision: "UA-30" }).reason, "declared_subdivision");
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA" }).reason, "unknown_location");
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "RU-MOW" }).reason, "unknown_location", "a subdivision of another country");
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "UZ", ipSubdivision: "garbage" }).reason, "unknown_location");
  });

  it("fails closed: unknown location or a KYB mark never reaches Anthropic", () => {
    assert.equal(routeAnthropic({ declaredCountry: "UZ" }).reason, "unknown_location");
    assert.equal(routeAnthropic({ ipCountry: "UZ" }).reason, "unknown_location");
    assert.equal(routeAnthropic({}).reason, "unknown_location");
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "UZ", kybRestricted: true }).reason, "kyb");
  });

  it("matches the E6.4 registry's dated Anthropic snapshot", (t) => {
    const snap = path.join(repo, "gateway", "registry", "snapshots", `${ANTHROPIC_SNAPSHOT.id}.json`);
    const groups = path.join(repo, "gateway", "registry", "groups.json");
    if (!fs.existsSync(snap) || !fs.existsSync(groups)) return t.skip("gateway registry not present");
    const s = JSON.parse(fs.readFileSync(snap, "utf8"));
    assert.equal(s.mode, "allow");
    assert.deepEqual([...ANTHROPIC_SNAPSHOT.served].sort(), [...s.countries].sort());
    const g = JSON.parse(fs.readFileSync(groups, "utf8")).groups;
    const excluded = s.excludedRegions.flatMap((x: string) => (x.startsWith("@") ? g[x.slice(1)].members : [x]));
    assert.deepEqual([...ANTHROPIC_SNAPSHOT.excludedSubdivisions].sort(), [...excluded].sort());
    assert.equal(new Set(ANTHROPIC_SNAPSHOT.served).size, ANTHROPIC_SNAPSHOT.served.length, "no duplicates");
  });
});

describe("texts for a refused route", () => {
  const ru = (input: Parameters<typeof routeAnthropic>[0], lang?: string) => regionUnavailableText(routeAnthropic(input), input, lang);

  it("(б) for a place Anthropic does not serve, (в) for a served creator on a Russian or Belarusian IP", () => {
    assert.equal(ru({ declaredCountry: "RU", ipCountry: "RU" }), REGION_TEXTS.b.ru);
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "RU" }), `${REGION_TEXTS.vRuBy.ru} ${REGION_TEXTS.b.ru} ${REGION_TEXTS.local.ru}`);
    assert.equal(ru({ declaredCountry: "KZ", ipCountry: "BY" }), `${REGION_TEXTS.vRuBy.ru} ${REGION_TEXTS.b.ru} ${REGION_TEXTS.local.ru}`);
    assert.match(ru({ declaredCountry: "UZ", ipCountry: "CN" }), /^Пока вы в регионе, который Anthropic не обслуживает/);
    assert.match(ru({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-43" }), /^Пока вы в регионе, который Anthropic не обслуживает/);
  });

  it("its own text for an unknown location and for the KYB mark", () => {
    assert.equal(ru({ declaredCountry: "UZ" }), REGION_TEXTS.unknown.ru);
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "UZ", kybRestricted: true }), REGION_TEXTS.kyb.ru);
  });

  it("Uzbek and English versions; Uzbek keeps the ʻ letter (U+02BB)", () => {
    assert.match(ru({ declaredCountry: "UZ", ipCountry: "RU" }, "uz"), /^Rossiya yoki Belarusda ekansiz/);
    assert.match(REGION_TEXTS.b.uz, /koʻrsatmaydi/);
    assert.ok(!/[‘'`]/.test(Object.values(REGION_TEXTS).map((t) => t.uz).join(" ")), "no look-alike apostrophes in the Uzbek texts");
    assert.match(ru({ declaredCountry: "RU", ipCountry: "RU" }, "en"), /does not serve your region/);
    assert.equal(ru({ declaredCountry: "RU", ipCountry: "RU" }, "fr"), REGION_TEXTS.b.ru, "other languages get Russian");
  });

  it("until E7.8 the alternative brain answers with the text, spends nothing and keeps the conversation", async () => {
    const alt = new UnavailableAltBrain();
    const d = routeAnthropic({ declaredCountry: "RU", ipCountry: "RU" });
    const history = [{ role: "user" as const, content: "раньше" }];
    const r = await alt.run({ id: "t", prompt: "x", region: { declaredCountry: "RU", ipCountry: "RU" }, history }, d);
    assert.equal(r.status, "region_unavailable");
    assert.equal(r.costUsd, 0);
    assert.match(r.text, /^Облачный мозг Gargona работает через Anthropic/);
    assert.deepEqual(r.messages, history);
    assert.notEqual(r.messages, history, "a copy, not the caller's array");
  });
});
