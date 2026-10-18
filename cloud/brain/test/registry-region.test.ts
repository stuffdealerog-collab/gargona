import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import "./helpers.ts";
import { ANTHROPIC_SNAPSHOT, ANTHROPIC_SNAPSHOT_CONFIRMED, REGION_TEXTS, regionUnavailableText, routeAnthropic, type RegionInput } from "../src/region.ts";
import { mapRegistryReason, regionInputFromLocations, registryRegionPolicy, registryRequest, type RegistryRouteOk } from "../src/registry-region.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const gatewayRegistry = path.join(repo, "gateway", "src", "registry");

/** The real route_ok of the E6.4 registry (gateway package), loaded at run time so typecheck stays inside this package. */
async function realRouteOk(allowReconstructed: boolean): Promise<RegistryRouteOk | null> {
  if (!fs.existsSync(path.join(gatewayRegistry, "route.ts"))) return null;
  const load: any = await import(pathToFileURL(path.join(gatewayRegistry, "load.ts")).href);
  const route: any = await import(pathToFileURL(path.join(gatewayRegistry, "route.ts")).href);
  const reg = load.loadRegistry(undefined, { allowReconstructed });
  return (provider, req) => route.routeOk(reg, provider, req);
}

/**
 * The real route_ok over the registry as it will be once a staged snapshot is activated: the files
 * read as they are, the staged snapshot added to snapshots and to its provider's ids, in memory only.
 */
async function routeOkWithStaged(id: string): Promise<RegistryRouteOk | null> {
  const staged = path.join(repo, "gateway", "registry", "staged", `${id}.json`);
  const active = path.join(repo, "gateway", "registry", "snapshots", `${id}.json`);
  if (!fs.existsSync(path.join(gatewayRegistry, "route.ts"))) return null;
  const load: any = await import(pathToFileURL(path.join(gatewayRegistry, "load.ts")).href);
  const route: any = await import(pathToFileURL(path.join(gatewayRegistry, "route.ts")).href);
  const raw = load.readRawRegistry(load.DEFAULT_REGISTRY_DIR);
  if (!fs.existsSync(active)) {
    if (!fs.existsSync(staged)) return null;
    const snap = JSON.parse(fs.readFileSync(staged, "utf8"));
    raw.snapshots.push({ ...snap, $file: `${id}.json` });
    const p = raw.providers.providers.find((x: { id: string }) => x.id === snap.provider);
    p.snapshots = [...p.snapshots, id];
  }
  const reg = load.buildRegistry(raw, null, {});
  return (provider, req) => route.routeOk(reg, provider, req);
}

describe("region route through the registry (E6.4 route_ok)", () => {
  it("translates the input: country codes only, pseudo-codes and garbage become 'unknown', the occupied flag is kept", () => {
    assert.deepEqual(registryRequest({ declaredCountry: " uz ", ipCountry: "UA", ipSubdivision: "ua-43", ipOccupied: true }), {
      declared: { country: "UZ", region: null },
      ip: { country: "UA", region: "UA-43", occupied: true },
      kybRestricted: false,
    });
    for (const c of ["ZZ", "XX", "A1", "EU", "T1", "Uzbekistan", "U", "", null, undefined]) assert.equal(registryRequest({ declaredCountry: "UZ", ipCountry: c as string }).ip, null, String(c));
    assert.deepEqual(regionInputFromLocations({ country: "UZ" }, { country: "RU", region: "UA-43", occupied: true }, true), {
      declaredCountry: "UZ",
      declaredSubdivision: null,
      ipCountry: "RU",
      ipSubdivision: "UA-43",
      ipOccupied: true,
      kybRestricted: true,
    });
    assert.deepEqual(regionInputFromLocations(null, null), { declaredCountry: null, declaredSubdivision: null, ipCountry: null, ipSubdivision: null, kybRestricted: false });
  });

  it("maps every registry reason; anything unknown fails closed", () => {
    const cases: Array<[string, "declared" | "ip" | "kyb" | null, string]> = [
      ["ok", null, "ok"],
      ["declared_unknown", "declared", "unknown_location"],
      ["ip_unknown", "ip", "unknown_location"],
      ["region_unknown", "ip", "unknown_location"],
      ["country_excluded", "declared", "declared_country"],
      ["country_excluded", "ip", "ip_country"],
      ["region_excluded", "declared", "declared_subdivision"],
      ["occupied_territory", "ip", "ip_subdivision"],
      ["unverified_country", "declared", "unverified"],
      ["pending_written_confirmation", "ip", "unverified"],
      ["kyb_unsupported_control", "kyb", "kyb"],
      ["no_snapshot", null, "unavailable"],
      ["unknown_provider", null, "unavailable"],
      ["something_new", "ip", "unavailable"],
    ];
    for (const [reason, basis, want] of cases) assert.equal(mapRegistryReason(reason, basis), want, reason);
  });

  it("a registry that throws, or answers for another provider, never sends the task to Anthropic", () => {
    const throwing = registryRegionPolicy(() => {
      throw new Error("registry down");
    });
    assert.deepEqual(throwing.decide({ declaredCountry: "UZ", ipCountry: "UZ" }), { provider: "alt", ok: false, reason: "unavailable", snapshot: "none", basis: null, detail: "registry_error" });
    const other = registryRegionPolicy(() => ({ ok: true, provider: "openai", reason: "ok", basis: null, snapshotId: "openai-x" }));
    assert.equal(other.decide({ declaredCountry: "UZ", ipCountry: "UZ" }).ok, false);
    let asked = "";
    const custom = registryRegionPolicy((p, req) => ((asked = p), { ok: true, provider: p, reason: "ok", basis: null, snapshotId: "s", at: req.at }), { provider: "anthropic-eu", now: () => 42 });
    assert.equal(custom.decide({ declaredCountry: "UZ", ipCountry: "UZ" }).ok, true);
    assert.equal(asked, "anthropic-eu");
  });

  it("the real route_ok: same decisions as the built-in snapshot, verified-only by default (13 №132)", async (t) => {
    const strict = await realRouteOk(false);
    const open = await realRouteOk(true);
    if (!strict || !open) return t.skip("gateway registry not present");
    const viaRegistry = registryRegionPolicy(strict);
    const viaRegistryOpen = registryRegionPolicy(open);
    const inputs: RegionInput[] = [
      { declaredCountry: "UZ", ipCountry: "UZ" },
      { declaredCountry: "KZ", ipCountry: "KG" },
      { declaredCountry: "UZ", ipCountry: "RU" },
      { declaredCountry: "RU", ipCountry: "RU" },
      { declaredCountry: "BY", ipCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "CN" },
      { declaredCountry: "US", ipCountry: "US" },
      { declaredCountry: "UZ", ipCountry: "DE" },
      { declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-30" },
      { declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-43" },
      { declaredCountry: "UA", ipCountry: "UA" },
      { declaredCountry: "UA", declaredSubdivision: "UA-14", ipCountry: "UA", ipSubdivision: "UA-30" },
      { declaredCountry: "UZ", ipCountry: "UZ", kybRestricted: true },
      { declaredCountry: "UZ" },
      { ipCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "ZZ" },
      // An excluded oblast filed under RU by the geo base (with and without the occupied mark), and declared.
      { declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43", ipOccupied: true },
      { declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43" },
      { declaredCountry: "UZ", declaredSubdivision: "UA-14", ipCountry: "UZ" },
      // A subdivision of another country (the registry checks the prefix since the sprint 2 integration).
      { declaredCountry: "UZ", declaredSubdivision: "RU-MOW", ipCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "UZ", ipSubdivision: "KZ-75" },
    ];
    for (const input of inputs) {
      const r = viaRegistry.decide(input);
      const b = routeAnthropic(input);
      assert.equal(r.ok, b.ok, JSON.stringify(input));
      assert.equal(r.reason, b.reason, `${JSON.stringify(input)}: registry ${r.detail}`);
      assert.equal(r.snapshot, ANTHROPIC_SNAPSHOT.id);
      const ro = viaRegistryOpen.decide(input);
      const bo = routeAnthropic(input, ANTHROPIC_SNAPSHOT, { allowReconstructed: true });
      assert.equal(ro.reason, bo.reason, `open: ${JSON.stringify(input)}: registry ${ro.detail}`);
    }
    // An occupied region reported under RU by the geo resolver.
    const occupied = viaRegistry.decide({ declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43", ipOccupied: true });
    assert.equal(occupied.ok, false);
    assert.equal(occupied.basis, "ip");
    if (ANTHROPIC_SNAPSHOT.verification === "reconstructed") assert.equal(viaRegistry.decide({ declaredCountry: "US", ipCountry: "US" }).detail, "unverified_country");
    // A date before any snapshot: the registry has nothing to decide with.
    const early = registryRegionPolicy(strict, { now: () => Date.UTC(2020, 0, 1) }).decide({ declaredCountry: "UZ", ipCountry: "UZ" });
    assert.deepEqual([early.ok, early.reason, early.detail], [false, "unavailable", "no_snapshot"]);
  });

  it("the staged confirmed snapshot, activated in memory: the real route_ok and the brain's mirror agree on every input", async (t) => {
    const routeOk = await routeOkWithStaged(ANTHROPIC_SNAPSHOT_CONFIRMED.id);
    if (!routeOk) return t.skip("gateway registry or the staged snapshot not present");
    const viaRegistry = registryRegionPolicy(routeOk, { now: () => Date.UTC(2026, 10, 20) });
    const inputs: RegionInput[] = [
      { declaredCountry: "UZ", ipCountry: "UZ" },
      { declaredCountry: "US", ipCountry: "US" },
      { declaredCountry: "DE", ipCountry: "TR" },
      { declaredCountry: "BI", ipCountry: "ET" },
      { declaredCountry: "PR", ipCountry: "GL" },
      { declaredCountry: "UZ", ipCountry: "RU" },
      { declaredCountry: "RU", ipCountry: "RU" },
      { declaredCountry: "BY", ipCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "CN" },
      { declaredCountry: "UZ", ipCountry: "CK" },
      { declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-30" },
      { declaredCountry: "UA", ipCountry: "UA", ipSubdivision: "UA-43" },
      { declaredCountry: "UA", ipCountry: "UA" },
      { declaredCountry: "UA", declaredSubdivision: "UA-14", ipCountry: "UA", ipSubdivision: "UA-30" },
      { declaredCountry: "UZ", ipCountry: "RU", ipSubdivision: "UA-43", ipOccupied: true },
      { declaredCountry: "UZ", declaredSubdivision: "RU-MOW", ipCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "UZ", kybRestricted: true },
      { declaredCountry: "UZ" },
      { declaredCountry: "UZ", ipCountry: "ZZ" },
    ];
    for (const input of inputs) {
      const r = viaRegistry.decide(input);
      const b = routeAnthropic(input, ANTHROPIC_SNAPSHOT_CONFIRMED);
      assert.equal(r.ok, b.ok, JSON.stringify(input));
      assert.equal(r.reason, b.reason, `${JSON.stringify(input)}: registry ${r.detail}`);
      assert.equal(r.snapshot, ANTHROPIC_SNAPSHOT_CONFIRMED.id, JSON.stringify(input));
    }
  });

  it("texts for the new reasons: 'unverified' never says Anthropic does not serve the creator; 'unavailable' says nothing about the region", () => {
    const us = routeAnthropic({ declaredCountry: "US", ipCountry: "US" });
    assert.equal(regionUnavailableText(us, {}, "ru"), REGION_TEXTS.unverified.ru);
    assert.ok(!/не обслуживает ваш регион/.test(REGION_TEXTS.unverified.ru));
    assert.equal(regionUnavailableText({ provider: "alt", ok: false, reason: "unavailable", snapshot: "none" }, {}, "en"), REGION_TEXTS.unavailable.en);
    for (const k of ["unverified", "unavailable"] as const) {
      assert.match(REGION_TEXTS[k].uz, /oʻzingiz/);
      assert.ok(!/[‘'`]/.test(REGION_TEXTS[k].uz), `${k}: no look-alike apostrophes`);
      assert.ok(!/VPN|прокси|proxy/i.test(Object.values(REGION_TEXTS[k]).join(" ")), `${k}: no advice on getting around a provider`);
    }
  });
});
