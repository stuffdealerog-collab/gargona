/**
 * route_ok (note 23 «ось 1», §2.1 table and R1.4 acceptance rows), closed territories built from
 * the registry, and licence territories of open weights.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRegistry, DEFAULT_REGISTRY_DIR, loadRegistry, readRawRegistry } from "../src/registry/load.ts";
import { isClosedRequest, licenceOk, offeringOk, routeOk, snapshotFor, type RouteRequest } from "../src/registry/route.ts";
import type { Location } from "../src/registry/types.ts";
import { T0 } from "./helpers.ts";

const reg = loadRegistry();
const L = (country: string, region?: string, occupied?: boolean): Location => ({ country, region: region ?? null, occupied });
const req = (declared: Location | null, ip: Location | null, extra: Partial<RouteRequest> = {}): RouteRequest => ({ declared, ip, at: T0, ...extra });

test("cloud task from a Russian IP never goes to Anthropic; the reason is the IP sign", () => {
  const d = routeOk(reg, "anthropic", req(L("RU"), L("RU", "RU-MOW")));
  assert.equal(d.ok, false);
  assert.equal(d.reason, "country_excluded");
  assert.equal(d.basis, "declared");
  const uzInRussia = routeOk(reg, "anthropic", req(L("UZ"), L("RU", "RU-SPE")));
  assert.equal(uzInRussia.ok, false, "a user from Uzbekistan temporarily in Russia: not while the IP is Russian");
  assert.equal(uzInRussia.basis, "ip");
  assert.equal(uzInRussia.snapshotId, "anthropic-2026-10-18");
});

test("Kazakh with a Russian card and a Kazakh IP → Anthropic; Russian citizen living in Tashkent → Anthropic", () => {
  // The card country is axis 2 (commercial profile) and plays no part in route_ok.
  assert.equal(routeOk(reg, "anthropic", req(L("KZ"), L("KZ", "KZ-75"))).ok, true);
  assert.equal(routeOk(reg, "anthropic", req(L("UZ"), L("UZ", "UZ-TK"))).ok, true);
});

test("Ukraine: Zaporizhzhia, Kherson, Donetsk, Luhansk and Crimea → not Anthropic; Lviv → Anthropic; no region → not decided", () => {
  for (const region of ["UA-23", "UA-65", "UA-14", "UA-09", "UA-43", "UA-40"]) {
    const d = routeOk(reg, "anthropic", req(L("UA"), L("UA", region)));
    assert.equal(d.ok, false, region);
    assert.equal(d.reason, "region_excluded");
  }
  assert.equal(routeOk(reg, "anthropic", req(L("UA"), L("UA", "UA-46"))).ok, true);
  const declaredZap = routeOk(reg, "anthropic", req(L("UA", "UA-23"), L("UA", "UA-46")));
  assert.equal(declaredZap.ok, false, "declared Zaporizhzhia region at purchase counts too");
  assert.equal(declaredZap.basis, "declared");
  assert.equal(routeOk(reg, "anthropic", req(L("UA"), L("UA"))).reason, "region_unknown");
});

test("Hong Kong, China, Belarus and other places off the Anthropic list → not Anthropic", () => {
  for (const c of ["HK", "CN", "MO", "BY", "AF", "VE", "MM"]) assert.equal(routeOk(reg, "anthropic", req(L(c), L(c))).ok, false, c);
});

test("KYB: a company controlled from an unsupported region gets no Anthropic route; other providers ignore the flag", () => {
  const d = routeOk(reg, "anthropic", req(L("KZ"), L("KZ", "KZ-75"), { kybRestricted: true }));
  assert.equal(d.reason, "kyb_unsupported_control");
  assert.equal(d.basis, "kyb");
  assert.equal(routeOk(reg, "runpod", req(L("KZ"), L("KZ", "KZ-75"), { kybRestricted: true })).ok, true);
});

test("a region of another country is an unknown location (23 §2.1), as in the cloud brain's built-in snapshot", () => {
  // UZ + RU-MOW used to pass as UZ; the brain answers unknown_location for it (cloud/brain/src/region.ts).
  const declared = routeOk(reg, "anthropic", req(L("UZ", "RU-MOW"), L("UZ", "UZ-TK")));
  assert.deepEqual([declared.ok, declared.reason, declared.basis], [false, "region_unknown", "declared"]);
  const ip = routeOk(reg, "anthropic", req(L("UZ"), L("UZ", "KZ-75")));
  assert.deepEqual([ip.ok, ip.reason, ip.basis], [false, "region_unknown", "ip"]);
  // An excluded region decides first, whatever country the geo base files it under (Crimea under RU).
  assert.equal(routeOk(reg, "anthropic", req(L("UZ"), L("RU", "UA-43"))).reason, "region_excluded");
  assert.equal(routeOk(reg, "anthropic", req(L("UZ"), L("UZ", "UZ-TK"))).ok, true);
});

test("no IP (a bot message) or no declared country → nothing is routed", () => {
  assert.equal(routeOk(reg, "anthropic", req(L("UZ"), null)).reason, "ip_unknown");
  assert.equal(routeOk(reg, "anthropic", req(null, L("UZ"))).reason, "declared_unknown");
});

test("generation providers from the same registry: Google, ElevenLabs, BytePlus exclude Russia; RunPod does not; fal waits for a letter", () => {
  const ru = req(L("RU"), L("RU", "RU-MOW"));
  assert.equal(routeOk(reg, "google", ru).reason, "country_excluded");
  assert.equal(routeOk(reg, "openai", ru).reason, "country_excluded");
  assert.equal(routeOk(reg, "elevenlabs", ru).reason, "country_excluded");
  assert.equal(routeOk(reg, "byteplus", ru).reason, "country_excluded", "BytePlus: RU confirmed absent");
  assert.equal(routeOk(reg, "runpod", ru).ok, true, "RunPod does not name Russia");
  assert.equal(routeOk(reg, "fal", ru).reason, "pending_written_confirmation");
  assert.equal(routeOk(reg, "freemius", ru).reason, "country_excluded", "no Freemius checkout for Russia");
  const us = req(L("US"), L("US"));
  assert.equal(routeOk(reg, "elevenlabs", us).ok, true);
  assert.equal(routeOk(reg, "byteplus", us).reason, "country_excluded", "BytePlus: USA confirmed absent");
  const de = req(L("DE"), L("DE"));
  assert.equal(routeOk(reg, "byteplus", de).reason, "unverified_country", "partial list: unknown countries are not routed");
  assert.equal(routeOk(reg, "byteplus", req(L("UZ"), L("UZ"))).ok, true);
});

test("RunPod and ElevenLabs: Syria excluded; occupied Donetsk under a Russian IP excluded, government-held Kramatorsk not (RunPod)", () => {
  assert.equal(routeOk(reg, "runpod", req(L("SY"), L("SY"))).reason, "country_excluded");
  assert.equal(routeOk(reg, "runpod", req(L("RU"), L("RU", "UA-14", true))).reason, "occupied_territory");
  assert.equal(routeOk(reg, "runpod", req(L("UA"), L("UA", "UA-14"))).ok, true);
  assert.equal(routeOk(reg, "elevenlabs", req(L("UA"), L("UA", "UA-14"))).reason, "region_excluded", "ElevenLabs blocks the whole oblast by IP");
});

test("only verified countries route: a reconstructed list passes the countries of its confirmed facts unless the owner allows the list as written", () => {
  // Anthropic's list is reconstructed: Germany is on it, but nobody compared it with the live page.
  const de = req(L("DE"), L("DE"));
  assert.equal(routeOk(reg, "anthropic", de).reason, "unverified_country");
  // OpenAI and Google: confirmed against the live pages on 2026-10-18 (second check): every listed country routes.
  assert.equal(routeOk(reg, "google", req(L("KZ"), L("KZ"))).ok, true, "Google: confirmed list");
  assert.equal(routeOk(reg, "google", req(L("DE"), L("DE"))).snapshotId, "google-2026-10-18-2");
  assert.equal(routeOk(reg, "openai", req(L("FR"), L("FR"))).ok, true, "OpenAI: confirmed list");
  assert.equal(routeOk(reg, "openai", req(L("RU"), L("RU", "RU-MOW"))).reason, "country_excluded");
  assert.equal(routeOk(reg, "openai", req(L("UA"), L("UA", "UA-43"))).reason, "region_excluded", "Ukraine's unnamed exceptions: Crimea stays out");
  assert.equal(routeOk(reg, "openai", req(L("UA"), L("UA", "UA-46"))).ok, true);
  // BytePlus: the platform list is confirmed, Seedance's own list is not: UZ/KZ/KG route, countries off the list are excluded, the rest unverified.
  assert.equal(routeOk(reg, "byteplus", req(L("UZ"), L("UZ"))).snapshotId, "byteplus-2026-10-18-2");
  assert.equal(routeOk(reg, "byteplus", req(L("UZ"), L("UZ"))).ok, true);
  assert.equal(routeOk(reg, "byteplus", req(L("UA"), L("UA", "UA-30"))).reason, "country_excluded");
  assert.equal(routeOk(reg, "byteplus", req(L("DE"), L("DE"))).reason, "unverified_country");
  const lax = loadRegistry(undefined, { allowReconstructed: true });
  assert.equal(routeOk(lax, "anthropic", de).ok, true, "GATEWAY_ALLOW_RECONSTRUCTED=1");
  assert.equal(routeOk(lax, "anthropic", req(L("RU"), L("RU", "RU-MOW"))).reason, "country_excluded", "the flag never lets in what the list excludes");
  // A partial denylist (terms not fully read) passes only what was checked, not everyone outside the embargo.
  assert.equal(routeOk(reg, "minimax", req(L("US"), L("US"))).reason, "unverified_country");
  assert.equal(routeOk(reg, "minimax", req(L("DE"), L("DE"))).reason, "unverified_country");
  assert.equal(routeOk(reg, "minimax", req(L("UZ"), L("UZ", "UZ-TK"))).ok, true);
  assert.equal(routeOk(reg, "kling", req(L("RU"), L("RU", "RU-MOW"))).reason, "pending_written_confirmation");
});

test("partner models on fal carry their owner's terms: Veo for China or Hong Kong is refused by Google's list, Seedance on fal by fal's", () => {
  const veo = reg.models.get("video.veo31.fast.t2v")!;
  const viaFal = veo.offerings.find((o) => o.provider === "fal")!;
  assert.equal(viaFal.ownerTerms, "google");
  for (const c of ["CN", "HK"]) {
    const d = offeringOk(reg, veo, viaFal, req(L(c), L(c)));
    assert.equal(d.ok, false, c);
    assert.equal(d.reason, "country_excluded");
    assert.equal(d.route.provider, "google", "the decision that said no is Google's");
    assert.equal(d.route.snapshotId, "google-2026-10-18-2");
    assert.equal(routeOk(reg, "fal", req(L(c), L(c))).ok, true, "fal alone would have served it");
  }
  const uz = offeringOk(reg, veo, viaFal, req(L("UZ"), L("UZ")));
  assert.deepEqual([uz.ok, uz.route.provider, uz.ownerRoute?.provider], [true, "fal", "google"]);
  const seedance = reg.models.get("video.seedance25.t2v")!.offerings.find((o) => o.provider === "fal")!;
  assert.equal(seedance.ownerTerms, null, "fal distributes Seedance as ByteDance's partner (decision of 2026-10-18)");
  assert.equal(reg.models.get("video.kling30.std.t2v")!.offerings.find((o) => o.provider === "fal")!.ownerTerms, "kling");
  // Partner models of sprint 5a carry their owner: Google (Veo, Nano Banana, Lyria, Gemini TTS), Kling, MiniMax, OpenAI, ElevenLabs.
  const owner = (id: string) => reg.models.get(id)!.offerings[0].ownerTerms;
  assert.deepEqual(
    ["image.nanobanana2.t2i", "music.lyria35", "voice.gemini.flash", "video.h3.t2v", "image.gptimage2.t2i", "voice.elevenlabs.v4", "sfx.elevenlabs.v2", "music.elevenlabs.v25"].map(owner),
    ["google", "google", "google", "minimax", "openai", "elevenlabs", "elevenlabs", "elevenlabs"],
  );
  assert.deepEqual(["image.seedream5.lite.t2i", "video.ltx25.fast.t2v", "image.krea2.large", "3d.hunyuan3d31.pro", "sfx.mirelo.sfx2"].map(owner), [null, null, null, null, null]);
});

test("providers without a dated snapshot are never routed (YouTube API, connectors)", () => {
  assert.equal(routeOk(reg, "youtube_api", req(L("UZ"), L("UZ"))).reason, "no_snapshot");
  assert.equal(routeOk(reg, "nobody", req(L("UZ"), L("UZ"))).reason, "unknown_provider");
});

test("the newest snapshot checked on or before the request date applies", () => {
  const r = structuredClone(readRawRegistry(DEFAULT_REGISTRY_DIR)) as any;
  const newer = structuredClone(r.snapshots.find((s: any) => s.id === "runpod-2026-10-18"));
  Object.assign(newer, { id: "runpod-2026-12-01", checkedAt: "2026-12-01", $file: "runpod-2026-12-01.json" });
  newer.countries.push("RU");
  r.snapshots.push(newer);
  r.providers.providers.find((p: any) => p.id === "runpod").snapshots.push("runpod-2026-12-01");
  const reg2 = buildRegistry(r);
  const ru = (at: number) => routeOk(reg2, "runpod", { declared: L("RU"), ip: L("RU", "RU-MOW"), at });
  assert.equal(ru(T0).ok, true);
  assert.equal(ru(T0).snapshotId, "runpod-2026-10-18");
  assert.equal(ru(Date.UTC(2026, 11, 2)).ok, false);
  assert.equal(ru(Date.UTC(2026, 11, 2)).snapshotId, "runpod-2026-12-01");
  assert.equal(snapshotFor(reg2, "runpod", Date.UTC(2026, 9, 1)), null, "before the first check there is no snapshot");
});

test("closed territories come from the registry: embargo + RunPod; Russia, Belarus and China are not closed", () => {
  const closed = (loc: Location) => isClosedRequest(reg, req(loc, loc)).closed;
  for (const loc of [L("CU"), L("IR"), L("KP"), L("SY"), L("RU", "UA-43", true), L("RU", "UA-40", true), L("RU", "UA-14", true), L("RU", "UA-09", true), L("RU", "UA-65", true), L("RU", "UA-23", true)]) {
    assert.equal(closed(loc), true, JSON.stringify(loc));
  }
  for (const loc of [L("RU", "RU-MOW"), L("BY"), L("CN"), L("HK"), L("UA", "UA-23"), L("UA", "UA-14"), L("UZ")]) {
    assert.equal(closed(loc), false, JSON.stringify(loc));
  }
  assert.deepEqual(isClosedRequest(reg, req(L("SY"), L("SY"))).by, ["runpod-2026-10-18"], "Syria is closed only through RunPod");
  assert.equal(isClosedRequest(reg, req(L("UZ"), L("RU", "UA-43", true))).closed, true, "a Crimean IP closes the request");
});

test("licence territories: H3 weights wait for the answer and never serve the USA/EU; Hunyuan3D not used; Krea 2 caps", () => {
  const h3 = reg.models.get("video.h3.turbo")!;
  const open = h3.offerings.find((o) => o.weights === "open")!;
  const api = h3.offerings.find((o) => o.weights === "api")!;
  const uz = req(L("UZ"), L("UZ"));
  assert.equal(licenceOk(reg, open, uz).reason, "licence_pending");
  assert.equal(licenceOk(reg, api, uz).reason, "ok");
  assert.equal(offeringOk(reg, h3, api, uz).ok, true);
  assert.equal(offeringOk(reg, h3, api, req(L("RU"), L("RU", "RU-MOW"))).reason, "pending_written_confirmation", "MiniMax API: Russia waits for a letter");

  // Once MiniMax answers (openWeightsOnOurGpus true), the territory clause still applies to users and servers.
  const r = structuredClone(readRawRegistry(DEFAULT_REGISTRY_DIR)) as any;
  Object.assign(r.licences.licences.find((l: any) => l.id === "minimax-h3"), { status: "ok", openWeightsOnOurGpus: true });
  const reg2 = buildRegistry(r);
  assert.equal(licenceOk(reg2, open, uz).reason, "ok");
  assert.equal(licenceOk(reg2, open, req(L("US"), L("US"))).reason, "licence_territory");
  assert.equal(licenceOk(reg2, open, req(L("UZ"), L("DE"))).reason, "licence_territory", "an IP in the EU is enough");
  assert.equal(licenceOk(reg2, { ...open, serverRegion: "US" }, uz).reason, "licence_server_territory");
  assert.equal(licenceOk(reg2, { ...open, serverRegion: "CA" }, req(L("RU"), L("RU", "RU-MOW"))).reason, "ok", "Russia is inside the H3 territory");

  const hy = reg.models.get("3d.hunyuan3d21")!;
  assert.equal(licenceOk(reg, hy.offerings[0], uz).reason, "licence_not_used");
  assert.equal(offeringOk(reg, hy, hy.offerings[0], uz).reason, "model_disabled");

  const krea = reg.models.get("image.krea2.turbo")!.offerings[0];
  Object.assign(r.licences.licences.find((l: any) => l.id === "krea-2"), { status: "ok", openWeightsOnOurGpus: true });
  const reg3 = buildRegistry(r);
  assert.equal(licenceOk(reg3, krea, uz, { companyRevenueUsd12m: 999_999 }).reason, "ok");
  assert.equal(licenceOk(reg3, krea, uz, { companyRevenueUsd12m: 1_000_000 }).reason, "licence_revenue_cap");
  assert.equal(licenceOk(reg3, krea, req(L("RU"), L("RU", "RU-MOW"))).reason, "licence_pending_region", "Krea 2 for Russia waits for answer C5");
  assert.equal(licenceOk(reg3, krea, req(L("IR"), L("IR"))).reason, "licence_territory");
});
