/** E6.4: the registry data loads, carries the dated facts of the 2026-10-18 check, and bad data is rejected. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildRegistry, loadRegistry, readRawRegistry, RegistryError, DEFAULT_REGISTRY_DIR } from "../src/registry/load.ts";
import { routeOk, snapshotFor } from "../src/registry/route.ts";
import { T0 } from "./helpers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const reg = loadRegistry();
const EU = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"];

test("the shipped registry loads and every provider of the plan has a dated snapshot", () => {
  for (const p of ["anthropic", "openai", "google", "elevenlabs", "byteplus", "runpod", "freemius", "lava", "fal", "embargo"]) {
    const s = snapshotFor(reg, p, T0);
    assert.ok(s, `${p} has a snapshot`);
    assert.equal(s.checkedAt, "2026-10-18", `${p} checked on 2026-10-18`);
    assert.ok(s.id === `${p}-2026-10-18` || s.id === `${p}-2026-10-18-2`, `${p} snapshot id is dated (-2: the second check of the day)`);
  }
  assert.equal(reg.groups.get("EU")?.length, 27);
  assert.deepEqual([...reg.groups.get("EU")!].sort(), [...EU].sort());
});

test("Anthropic snapshot: supported-regions facts confirmed on 2026-10-18", () => {
  const s = snapshotFor(reg, "anthropic", T0)!;
  assert.equal(s.mode, "allow");
  assert.equal(s.policyEffectiveFrom, "2026-11-12");
  assert.equal(s.kybApplies, true);
  for (const c of ["UZ", "KZ", "KG", "UA", "US", "GB", "DE", "GE", "AM", "TR", "AE"]) assert.ok(s.countries.has(c), `${c} supported`);
  for (const c of ["RU", "BY", "CN", "HK", "MO", "AF", "VE", "MM", "CU", "IR", "KP", "SY"]) assert.ok(!s.countries.has(c), `${c} not supported`);
  assert.deepEqual([...s.excludedRegions].sort(), ["UA-09", "UA-14", "UA-23", "UA-40", "UA-43", "UA-65"]);
  assert.ok(s.confirmedFacts.length >= 5);
});

test("licences: MiniMax H3 territory clause, Krea 2 thresholds, LTX-2, Wan Apache-2.0, Hunyuan3D exclusions", () => {
  const h3 = reg.licences.get("minimax-h3")!;
  for (const c of ["US", "GB", "KR", ...EU]) assert.ok(h3.excludedUserTerritories.countries.has(c), `H3 excludes ${c}`);
  for (const c of ["RU", "BY", "UZ", "CA", "JP", "NO", "IS"]) assert.ok(!h3.excludedUserTerritories.countries.has(c), `H3 allows ${c}`);
  assert.deepEqual([...h3.excludedServerTerritories.countries].sort(), [...h3.excludedUserTerritories.countries].sort());
  assert.equal(h3.outputsRestrictedOutsideTerritory, true, "clause V.4");
  assert.equal(h3.status, "pending_answer");
  assert.equal(h3.openWeightsOnOurGpus, false);
  assert.equal(h3.revenueCapUsd, 20_000_000);
  assert.match(h3.attribution ?? "", /MiniMax H3/);

  const krea = reg.licences.get("krea-2")!;
  assert.equal(krea.revenueCapUsd, 1_000_000);
  assert.equal(krea.terminationNoticeDays, 30);
  assert.equal(krea.contentFiltersRequired, true);
  assert.ok(krea.pendingUserCountries.has("RU"));

  const ltx = reg.licences.get("ltx-2")!;
  assert.equal(ltx.revenueCapUsd, 10_000_000);
  assert.equal(ltx.sanctionsScreening, true);
  assert.ok(ltx.excludedUserTerritories.countries.has("IR"));
  assert.ok(!ltx.excludedUserTerritories.countries.has("RU"));

  const apache = reg.licences.get("apache-2.0")!;
  assert.equal(apache.status, "ok");
  assert.equal(apache.excludedUserTerritories.countries.size, 0);
  assert.equal(reg.models.get("video.wan22.720p")!.licence, "apache-2.0");

  const hy = reg.licences.get("hunyuan3d-2.1")!;
  for (const c of ["GB", "KR", ...EU]) assert.ok(hy.excludedUserTerritories.countries.has(c));
  assert.ok(!hy.excludedUserTerritories.countries.has("US"), "Hunyuan3D does not exclude the USA");
  assert.equal(hy.status, "not_used");
  assert.equal(hy.outputsRestrictedOutsideTerritory, true, "clause 5(c)");
});

test("models carry 04 §4.3 prices and resolved licences per offering", () => {
  const wan = reg.models.get("video.wan22.720p")!;
  assert.equal(wan.credits, 8);
  assert.equal(wan.offerings[0].provider, "runpod");
  assert.equal(wan.offerings[0].licence, "apache-2.0");
  const h3 = reg.models.get("video.h3.turbo")!;
  assert.equal(h3.offerings.find((o) => o.weights === "open")!.licence, "minimax-h3");
  assert.equal(h3.offerings.find((o) => o.weights === "api")!.licence, "provider-terms");
  // 19.10 costs × tier (sprint 5a): Seedance 2.5 720p 5 s = 5 × 71, Kling 3.0 Standard 5 s silent = 5 × 12.6.
  assert.equal(reg.models.get("video.seedance25.t2v")!.credits, 355);
  assert.equal(reg.models.get("video.kling30.std.t2v")!.credits, 63);
});

function raw() {
  return structuredClone(readRawRegistry(DEFAULT_REGISTRY_DIR)) as ReturnType<typeof readRawRegistry> & Record<string, any>;
}

test("loader rejects bad codes, unknown groups, dangling and mismatched references, undated ids", () => {
  const r = raw();
  const snaps = r.snapshots as any[];
  const anth = snaps.find((s) => s.id === "anthropic-2026-10-18");
  anth.countries.push("Russia");
  anth.excludedRegions.push("@NOPE");
  const fal = snaps.find((s) => s.id === "fal-2026-10-18");
  fal.id = "fal-latest";
  (r.providers as any).providers.find((p: any) => p.id === "runpod").snapshots.push("runpod-2099-01-01");
  (r.models as any).models[0].offerings.push({ provider: "nobody", providerModel: "x", weights: "open", estCostUsd: 1, priority: 9 });
  (r.licences as any).licences.find((l: any) => l.id === "minimax-h3").excludedUserTerritories.push("@EUROPE");
  let err: RegistryError | null = null;
  try {
    buildRegistry(r);
  } catch (e) {
    err = e as RegistryError;
  }
  assert.ok(err instanceof RegistryError);
  const all = err.problems.join("\n");
  assert.match(all, /"Russia" is neither a country nor a region code/);
  assert.match(all, /unknown group @NOPE/);
  assert.match(all, /id must be "<provider>-<checkedAt>"/);
  assert.match(all, /snapshot runpod-2099-01-01 does not exist/);
  assert.match(all, /provider nobody does not exist/);
  assert.match(all, /open weights need serverRegion/);
  assert.match(all, /unknown group @EUROPE/);
});

test("an unreferenced snapshot and a partial-list mistake are reported", () => {
  const r = raw();
  (r.snapshots as any[]).push({ ...structuredClone((r.snapshots as any[])[0]), id: "anthropic-2026-10-01", checkedAt: "2026-10-01", $file: "anthropic-2026-10-01.json" });
  (r.snapshots as any[]).find((s) => s.id === "runpod-2026-10-18").absentCountries = ["RU"];
  assert.throws(
    () => buildRegistry(r),
    (e: unknown) =>
      e instanceof RegistryError &&
      e.problems.some((p) => p.includes("anthropic-2026-10-01") && p.includes("not referenced")) &&
      e.problems.some((p) => p.includes("absentCountries only make sense")),
  );
});

test("loader: substitutes never cost more, owner terms name a provider with a snapshot, verified countries only where they mean something", () => {
  const r = raw();
  const models = (r.models as any).models as any[];
  models.find((m) => m.id === "video.wan22.720p.now").substitutes = ["video.seedance25.t2v"];
  models.find((m) => m.id === "video.veo31.fast.t2v").offerings[0].ownerTerms = "googel";
  models.find((m) => m.id === "image.nanobanana2.t2i").offerings[0].ownerTerms = "youtube_api";
  models.find((m) => m.id === "video.kling30.std.t2v").offerings[0].ownerTerms = "fal";
  const snaps = r.snapshots as any[];
  snaps.find((s) => s.id === "runpod-2026-10-18").verifiedCountries = ["UZ"];
  snaps.find((s) => s.id === "minimax-2026-10-18").verifiedCountries.push("CU");
  let err: RegistryError | null = null;
  try {
    buildRegistry(r);
  } catch (e) {
    err = e as RegistryError;
  }
  assert.ok(err instanceof RegistryError);
  const all = err.problems.join("\n");
  assert.match(all, /substitute video.seedance25.t2v costs 355 credits, more than 12/);
  assert.match(all, /ownerTerms provider googel does not exist/);
  assert.match(all, /ownerTerms provider youtube_api has no dated snapshot/);
  assert.match(all, /ownerTerms names the offering's own provider/);
  assert.match(all, /snapshot runpod-2026-10-18: verifiedCountries only make sense/);
  assert.match(all, /CU is both excluded and verified to pass/);
});

test("a second check on the same day: the -2 snapshot wins; ids keep the provider and date", () => {
  assert.equal(snapshotFor(reg, "openai", T0)?.id, "openai-2026-10-18-2");
  assert.equal(snapshotFor(reg, "openai", T0)?.verification, "confirmed");
  assert.equal(reg.snapshots.get("openai-2026-10-18")?.verification, "reconstructed", "the earlier check stays as it was");
  const raw = readRawRegistry(path.resolve(HERE, "../registry"));
  const bad = { ...(raw.snapshots[0] as Record<string, unknown>) };
  bad.id = `${bad.provider}-${bad.checkedAt}-1`;
  assert.throws(() => buildRegistry({ ...raw, snapshots: [...raw.snapshots, bad] }), /second check on the same day|-<2\.\.9>/);
});

test("the staged confirmed Anthropic snapshot loads and routes the live list (activation: handoff to stream 5)", () => {
  const raw = readRawRegistry(path.resolve(HERE, "../registry"));
  const staged = JSON.parse(fs.readFileSync(path.resolve(HERE, "../registry/staged/anthropic-2026-10-18-2.json"), "utf8")) as Record<string, unknown>;
  const providers = structuredClone(raw.providers) as { providers: Array<{ id: string; snapshots: string[] }> };
  providers.providers.find((p) => p.id === "anthropic")!.snapshots.push("anthropic-2026-10-18-2");
  const withStaged = buildRegistry({ ...raw, providers, snapshots: [...raw.snapshots, { ...staged, $file: "anthropic-2026-10-18-2.json" }] });
  const s = snapshotFor(withStaged, "anthropic", T0)!;
  assert.deepEqual([s.id, s.verification], ["anthropic-2026-10-18-2", "confirmed"]);
  const L = (country: string, region: string | null = null) => ({ country, region });
  const ok = (c: string, region: string | null = null) => routeOk(withStaged, "anthropic", { declared: L(c), ip: L(c, region), at: T0 });
  for (const c of ["UZ", "KZ", "KG", "US", "DE", "FR", "JP", "ET", "ZW", "PR", "GU"]) assert.equal(ok(c).ok, true, c);
  for (const c of ["RU", "BY", "CN", "HK", "MO", "IR", "KP", "CU", "SY", "VE", "AF", "MM"]) assert.equal(ok(c).reason, "country_excluded", c);
  assert.equal(ok("UA", "UA-30").ok, true);
  for (const r of ["UA-43", "UA-40", "UA-14", "UA-65", "UA-09", "UA-23"]) assert.equal(ok("UA", r).reason, "region_excluded", r);
  assert.equal(routeOk(withStaged, "anthropic", { declared: L("UZ"), ip: L("UZ"), kybRestricted: true, at: T0 }).reason, "kyb_unsupported_control");
  assert.equal(snapshotFor(reg, "anthropic", T0)?.id, "anthropic-2026-10-18", "not active in the shipped registry yet");
});
