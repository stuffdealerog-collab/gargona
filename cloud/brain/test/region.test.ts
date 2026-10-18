import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANTHROPIC_SNAPSHOT, ANTHROPIC_SNAPSHOT_CONFIRMED, ANTHROPIC_SNAPSHOT_RECONSTRUCTED, ANTHROPIC_SNAPSHOTS, REGION_TEXTS, regionUnavailableText, routeAnthropic, UnavailableAltBrain, type RegionSnapshot } from "../src/region.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("region route (route_ok for Anthropic)", () => {
  it("served and verified countries go to Anthropic", () => {
    for (const c of ["UZ", "KZ", "KG"]) assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: c }).ok, true, c);
    assert.equal(routeAnthropic({ declaredCountry: "uz", ipCountry: " kz " }).ok, true);
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-30" }).ok, true, "Kyiv");
  });

  it("decision 13 №132: a served country not yet checked against the live list is 'unverified' until the owner accepts the list", () => {
    const R = ANTHROPIC_SNAPSHOT_RECONSTRUCTED;
    for (const c of ["US", "DE", "TJ", "TR"]) {
      assert.deepEqual(routeAnthropic({ declaredCountry: c, ipCountry: c }, R), { provider: "alt", ok: false, reason: "unverified", snapshot: R.id, basis: "declared" }, c);
      assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: c }, R, { allowReconstructed: true }).ok, true, c);
    }
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "DE" }, R).basis, "ip", "travel to an unverified country: the IP sign");
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "RU" }, R, { allowReconstructed: true }).reason, "ip_country", "accepting the list never opens an excluded country");
    assert.equal(routeAnthropic({ declaredCountry: "DE", ipCountry: "DE" }, { ...R, verification: "confirmed" }).ok, true, "a confirmed list routes every served country");
  });

  it("the staged confirmed list (anthropic-2026-10-18-2): every served country routes, the twelve absent countries and the excluded oblasts still do not", () => {
    const C = ANTHROPIC_SNAPSHOT_CONFIRMED;
    for (const c of ["US", "DE", "TR", "TJ", "UZ", "KZ", "BI", "ET", "ZW", "PR", "GL"]) assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: c }, C).ok, true, c);
    for (const c of ["RU", "BY", "CN", "HK", "MO", "AF", "VE", "MM", "CU", "IR", "KP", "SY", "CK", "NU", "EH"]) {
      assert.equal(routeAnthropic({ declaredCountry: c, ipCountry: c }, C).reason, "declared_country", c);
      assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: c }, C).reason, "ip_country", c);
    }
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-43" }, C).reason, "ip_subdivision");
    assert.equal(routeAnthropic({ declaredCountry: "UA", ipCountry: "UA" }, C).reason, "unknown_location");
    assert.equal(routeAnthropic({ declaredCountry: "UZ", ipCountry: "UZ", kybRestricted: true }, C).reason, "kyb");
    // Nothing the reconstructed list served is dropped: the second check only adds.
    for (const c of ANTHROPIC_SNAPSHOT_RECONSTRUCTED.served) assert.ok(C.served.includes(c), c);
    assert.deepEqual([...C.excludedSubdivisions].sort(), [...ANTHROPIC_SNAPSHOT_RECONSTRUCTED.excludedSubdivisions].sort());
  });

  it("an allow list: only countries on Anthropic's list pass, by both signals", () => {
    assert.deepEqual(routeAnthropic({ declaredCountry: "RU", ipCountry: "RU" }), { provider: "alt", ok: false, reason: "declared_country", snapshot: ANTHROPIC_SNAPSHOT.id, basis: "declared" });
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

  it("every mirror matches its registry file (snapshots/ or staged/), and the active one is the registry's newest for provider anthropic", (t) => {
    const reg = path.join(repo, "gateway", "registry");
    const groups = path.join(reg, "groups.json");
    if (!fs.existsSync(groups)) return t.skip("gateway registry not present");
    const g = JSON.parse(fs.readFileSync(groups, "utf8")).groups;
    const check = (m: RegionSnapshot) => {
      const file = ["snapshots", "staged"].map((d) => path.join(reg, d, `${m.id}.json`)).find((f) => fs.existsSync(f));
      assert.ok(file, `${m.id}: a registry file in snapshots/ or staged/`);
      const s = JSON.parse(fs.readFileSync(file!, "utf8"));
      assert.equal(s.id, m.id);
      assert.equal(s.mode, "allow");
      assert.equal(s.checkedAt, m.checkedAt);
      assert.deepEqual([...m.served].sort(), [...s.countries].sort(), m.id);
      const excluded = s.excludedRegions.flatMap((x: string) => (x.startsWith("@") ? g[x.slice(1)].members : [x]));
      assert.deepEqual([...m.excludedSubdivisions].sort(), [...excluded].sort(), m.id);
      assert.equal(new Set(m.served).size, m.served.length, `${m.id}: no duplicates`);
      assert.equal(m.verification, s.verification, m.id);
      assert.deepEqual([...m.verified].sort(), [...(s.verifiedCountries ?? [])].sort(), m.id);
      assert.deepEqual(s.pendingCountries ?? [], [], `${m.id}: pending countries are not mirrored`);
      assert.deepEqual(s.excludedOccupiedRegions ?? [], [], `${m.id}: occupied-region lists are not mirrored`);
    };
    for (const m of Object.values(ANTHROPIC_SNAPSHOTS)) check(m);
    // The brain's default must be what the registry routes with: its newest snapshot of provider "anthropic".
    const providers = JSON.parse(fs.readFileSync(path.join(reg, "providers.json"), "utf8")).providers as Array<{ id: string; snapshots: string[] }>;
    const ids = providers.find((p) => p.id === "anthropic")!.snapshots;
    // As the gateway picks it (gateway/src/registry/route.ts snapshotFor): the latest checkedAt, then
    // the later check of that day by its number ("-2" after the plain id), compared as numbers.
    const order = (id: string) => {
      const file = ["snapshots", "staged"].map((d) => path.join(reg, d, `${id}.json`)).find((f) => fs.existsSync(f));
      const checkedAt = file ? String(JSON.parse(fs.readFileSync(file, "utf8")).checkedAt) : (/(\d{4}-\d{2}-\d{2})/.exec(id)?.[1] ?? "");
      const seq = Number(/-(\d+)$/.exec(id.slice(id.indexOf(checkedAt) + checkedAt.length))?.[1] ?? 1);
      return { checkedAt, seq };
    };
    const byCheck = (a: string, b: string) => {
      const x = order(a);
      const y = order(b);
      return x.checkedAt < y.checkedAt ? -1 : x.checkedAt > y.checkedAt ? 1 : x.seq - y.seq;
    };
    assert.deepEqual(["anthropic-2099-01-01-10", "anthropic-2099-01-01", "anthropic-2099-01-01-2", "anthropic-2098-12-31-3"].sort(byCheck), ["anthropic-2098-12-31-3", "anthropic-2099-01-01", "anthropic-2099-01-01-2", "anthropic-2099-01-01-10"], "-10 after -2: numbers, not text");
    const newest = [...ids].sort(byCheck).at(-1);
    assert.equal(ANTHROPIC_SNAPSHOT.id, newest, "activate a snapshot on both sides in one commit: providers.json and ANTHROPIC_SNAPSHOT in src/region.ts");
    assert.ok(fs.existsSync(path.join(reg, "snapshots", `${ANTHROPIC_SNAPSHOT.id}.json`)), "the active snapshot is in snapshots/, not staged/");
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

  it("(в) never says «you are in Russia» for a region the geo base files under RU (Crimea, an occupied mark, another country's subdivision)", () => {
    const vRuBy = `${REGION_TEXTS.vRuBy.ru} ${REGION_TEXTS.b.ru} ${REGION_TEXTS.local.ru}`;
    const vOther = `${REGION_TEXTS.vOther.ru} ${REGION_TEXTS.b.ru} ${REGION_TEXTS.local.ru}`;
    const crimea = { declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43", ipOccupied: true };
    assert.equal(routeAnthropic(crimea).reason, "ip_subdivision", "an excluded oblast decides first, as in the registry");
    assert.equal(ru(crimea), vOther);
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43" }), vOther);
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "RU", ipOccupied: true }), vOther);
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "BY", ipSubdivision: "UA-30" }), REGION_TEXTS.unknown.ru, "a subdivision of another country is an unknown location");
    assert.equal(ru({ declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "RU-MOW" }), vRuBy);
    assert.equal(regionUnavailableText({ provider: "alt", ok: false, reason: "ip_subdivision", snapshot: "x", basis: "ip" }, crimea, "uz"), `${REGION_TEXTS.vOther.uz} ${REGION_TEXTS.b.uz} ${REGION_TEXTS.local.uz}`);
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
