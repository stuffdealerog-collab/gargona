// The retrospective trends backtest harness (E12.8, bench/backtest*): the dataset format and its rules, the
// engine (norms, eras, spread, outcomes, anti-peeking tuning, baselines, bootstrap), the dry run on two
// synthetic niches with the fake labeller, the cost estimator under the $20 cap, and the refusals of a live
// run without the owner's GARGONA_BACKTEST_APPROVED. Nothing here reaches the network or a real Claude: the
// live labeller is exercised only with a fake client object, and the approval variable is never set.
//   node test/trends-backtest.mjs
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Any socket from this process is a bug.
net.Socket.prototype.connect = function () {
  throw new Error("network in the backtest test");
};
globalThis.fetch = () => {
  throw new Error("network in the backtest test");
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const D = await import("../bench/backtest/dataset.mjs");
const S = await import("../bench/backtest/synth.mjs");
const E = await import("../bench/backtest/engine.mjs");
const M = await import("../bench/backtest/model.mjs");
const { runBacktest } = await import("../bench/backtest.mjs");

let failed = 0;
let passed = 0;
const ok = (c, msg) => {
  if (c) passed++;
  else failed++;
  console.log(`${c ? "  ok  " : "  FAIL"} ${msg}`);
};
const errOf = async (fn) => {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
};
const NOW = "2026-12-10T00:00:00.000Z";

// A small real-looking dataset (source youtube-data-api) built by hand.
function tiny({ collectedAt = "2026-12-01T00:00:00Z", extra = [] } = {}) {
  const channels = [
    { id: "c1", subscribers: 10_000 },
    { id: "c2", subscribers: 900_000, group: "net" },
    { id: "c3", subscribers: 20_000, group: "net" },
  ];
  const videos = [];
  let n = 0;
  for (const c of channels)
    for (let i = 0; i < 14; i++) {
      const day = String(1 + i * 2).padStart(2, "0");
      videos.push({ id: `${c.id}-v${i}`, channel: c.id, published: `2026-09-${day}`, views: 1000 + i, type: "short", title: `Steady ${i}` });
      n++;
    }
  return { schema: D.DATASET_SCHEMA, niche: { id: "tiny", label: "Tiny", lang: "en" }, source: "youtube-data-api", collectedAt, period: { from: "2026-08-01", to: "2026-11-30" }, channels, videos: videos.concat(extra) };
}

// ------------------------------------------------------------------ dataset
console.log("— dataset");
const synth = S.SYNTHETIC_NICHES.map((s) => S.syntheticNiche(s));
ok(synth.length === 2 && synth.map((d) => d.niche.id).join() === "uz-edu,en-tech" && synth.every((d) => d.source === "synthetic" && d.videos.length > 5000), `two synthetic niches (uz-edu ${synth[0].videos.length}, en-tech ${synth[1].videos.length} videos)`);
ok(JSON.stringify(S.syntheticNiche(S.SYNTHETIC_NICHES[0])) === JSON.stringify(synth[0]), "the synthetic generator is deterministic");
const clean = D.validateDataset(synth[0], { now: NOW });
ok(clean.videos.length === synth[0].videos.length && clean.dropped === 0, "a synthetic niche validates (all videos settled)");
const bad = { ...tiny(), schema: "x", videos: [{ id: "a", channel: "nope", published: "2026-13-01", views: -1, type: "reel", title: 5, truthFormat: "f" }] };
const be = await errOf(() => D.validateDataset(bad, { now: NOW }));
ok(be instanceof D.DatasetError && ["schema must be", 'channel "nope" is not in channels', "published: YYYY-MM-DD", "views: a whole number", 'type: "short" or "long"', "title: a string", "truthFormat: only synthetic"].every((x) => be.message.includes(x)), "a broken dataset is refused with every problem listed");
const old = await errOf(() => D.validateDataset(tiny({ collectedAt: "2026-10-01T00:00:00Z" }), { now: NOW }));
ok(old && /collected 70 days ago; raw API data is kept at most 30 days/.test(old.message), "real data older than 30 days is refused (note 16 §11.1 retention)");
const ahead = await errOf(() => D.validateDataset(tiny({ collectedAt: "2027-06-01T00:00:00Z" }), { now: NOW }));
ok(ahead instanceof D.DatasetError && /is in the future/.test(ahead.message) && D.validateDataset(tiny({ collectedAt: "2026-12-10T12:00:00Z" }), { now: NOW }).videos.length > 0, "a collection date more than a day in the future is refused (it would pass any retention check); a few hours ahead (clocks) is fine");
const young = D.validateDataset(tiny({ extra: [{ id: "young", channel: "c1", published: "2026-11-20", views: 5, type: "short", title: "Young" }] }), { now: NOW });
ok(young.dropped === 1 && !young.videos.some((v) => v.id === "young") && young.settledBy === "2026-11-01", "videos younger than 30 days at collection are dropped (no settled views)");

// ------------------------------------------------------------------ engine
console.log("— engine");
const t = tiny();
const labels = Object.fromEntries(t.videos.map((v) => [v.id, "steady"]));
const prep = E.prepare(t, labels);
const v10 = prep.videos.find((v) => v.id === "c1-v10");
ok(prep.videos.length === 12 && prep.noNorm === 30 && Math.abs(v10.multiple - 1010 / 1004.5) < 1e-9 && !prep.videos.some((v) => v.id === "c1-v9"), "the norm is causal: the median of the channel's EARLIER videos of the type, at least 10 of them (v10 against v0–v9)");
ok(prep.videos.find((v) => v.channel === "c1").weight === 1.5 && prep.videos.find((v) => v.channel === "c2").weight === 1 && prep.videos.find((v) => v.channel === "c3").unit === "net", "channels under 50K weigh 1.5; a network's channels share one unit");
const eras = E.prepare({ ...t, videos: t.videos.map((v, i) => (i < 7 ? { ...v, published: `2026-08-${String(10 + i).padStart(2, "0")}` } : v)) }, labels);
ok(eras.noNorm === prep.noNorm + 4, "videos on both sides of 27.08.2026 are not compared: c1's 7 + 7 never reach 10 earlier videos");
// A breakout of format "x" on two unrelated units (c1 small ×1.5, net counted once) before D.
const burst = tiny({
  extra: [
    { id: "x1", channel: "c1", published: "2026-10-05", views: 5000, type: "short", title: "X" },
    { id: "x2", channel: "c2", published: "2026-10-06", views: 4000, type: "short", title: "X" },
    { id: "x3", channel: "c3", published: "2026-10-07", views: 4000, type: "short", title: "X" },
    ...["2026-10-12", "2026-10-15", "2026-10-20"].map((d, i) => ({ id: `y${i}`, channel: "c1", published: d, views: 1500, type: "short", title: "X" })),
  ],
});
const bl = Object.fromEntries(burst.videos.map((v) => [v.id, /^[xy]/.test(v.id) ? "x" : "steady"]));
const bp = E.prepare(burst, bl);
const Dt = Date.parse("2026-10-10T00:00:00Z");
ok(E.spread(bp, "x", Dt, 2) === 3 && E.predictWeek(bp, Dt, { outlierMin: 2, spreadMin: 3 }).join() === "x" && E.predictWeek(bp, Dt, { outlierMin: 2, spreadMin: 4 }).length === 0 && E.spread(bp, "x", Dt, 5) === 0, "spread: c1 (small, 1.5) + the c2/c3 network once (its larger weight, 1.5) = 3; predicted at spread ≥ 3, not at 4");
const oc = E.outcome(bp, "x", Dt);
ok(oc.resolved && oc.hit && oc.n === 3 && oc.median > 1.3 && !E.outcome(bp, "steady", Date.parse("2026-11-20T00:00:00Z")).resolved, "outcome: 3 entries in the 28 days at ×1.5 of the norm is a hit; too few entries is unresolved");
ok(E.outlierListWeek(bp, Dt).join() === "x" && E.randomWeek(bp, Dt, 1, "s").length === 1 && E.randomWeek(bp, Dt, 1, "s").join() === E.randomWeek(bp, Dt, 1, "s").join(), "baselines: the outlier list and a seeded random pick");
const rows = [{ hits: 3, resolved: 4, preds: [1, 2, 3, 4] }, { hits: 1, resolved: 4, preds: [1, 2, 3, 4] }, { hits: 2, resolved: 2, preds: [1, 2] }];
const b1 = E.bootstrap(rows, { seed: "t" });
ok(b1 && b1[0] <= 0.6 && b1[1] >= 0.6 && b1[0] >= 0 && b1[1] <= 1 && JSON.stringify(b1) === JSON.stringify(E.bootstrap(rows, { seed: "t" })) && E.precision(rows).precision === 0.6, `bootstrap 90% interval over weeks around the precision 0.6: [${b1.map((x) => x.toFixed(2)).join(", ")}], deterministic`);
ok(E.wilsonLower(3, 3) < E.wilsonLower(45, 50) && E.wilsonLower(0, 0) === 0, "tuning prefers 45 of 50 over 3 of 3 (Wilson lower bound)");

console.log("— anti-peeking");
const sp = E.prepare(synth[0], Object.fromEntries(synth[0].videos.map((v) => [v.id, v.truthFormat])));
const split = E.splitWeeks(sp);
const tuned = E.tune(sp, split.train);
// Wreck the second half: every later video becomes a ×5 outlier of a new format. Nothing of the tuning may move.
const cut = new Date(split.test[0]).toISOString().slice(0, 10);
const wrecked = { ...synth[0], videos: synth[0].videos.map((v) => (v.published >= cut ? { ...v, views: v.views * 5, truthFormat: "wreck" } : v)) };
const wp = E.prepare(wrecked, Object.fromEntries(wrecked.videos.map((v) => [v.id, v.truthFormat])));
const wsplit = E.splitWeeks(wp);
ok(split.purged >= 3 && split.train.every((Dw) => Dw + 28 * 86400_000 <= split.test[0]) && JSON.stringify(E.tune(wp, wsplit.train)) === JSON.stringify(tuned), `thresholds come from the first half only (${JSON.stringify(tuned.chosen)}, ${split.purged} training weeks purged): wrecking the second half changes nothing in the tuning`);

// ------------------------------------------------------------------ dry run
console.log("— dry run (synthetic, fake labeller)");
const dry = await runBacktest({ env: {}, now: NOW });
const rep = dry.report;
ok(dry.status === "done" && rep.synthetic && rep.label === "SYNTHETIC — NOT A RESULT" && rep.mode === "dry-run" && rep.niches.length === 2, "the dry run finishes with two niches and the SYNTHETIC label");
ok(rep.niches.every((n) => n.model.precision > n.baselines.outlierList.precision && n.model.precision > n.baselines.random.precision && n.model.ci90 && n.model.ci90[0] <= n.model.precision && n.model.ci90[1] >= n.model.precision), `the planted trends are found: model ${rep.niches.map((n) => n.model.precision).join(" / ")} vs the outlier list ${rep.niches.map((n) => n.baselines.outlierList.precision).join(" / ")} vs random ${rep.niches.map((n) => n.baselines.random.precision).join(" / ")}, each with a 90% interval`);
ok(rep.niches.every((n) => n.weeks.train + n.weeks.purged + n.weeks.test === n.weeks.all && n.weeks.testFrom > n.weeks.trainFrom && n.thresholds.chosenOn === "train" && n.upperBound && typeof n.enough === "boolean"), "train and test halves (purged weeks between), thresholds from train, the upper-bound flag and the ≥ 50 predictions flag");
ok(rep.cost.estimate.model === "claude-haiku-5-5" && rep.cost.estimate.usd > 0 && rep.cost.estimate.usd < 1 && rep.cost.estimate.withinCap && rep.cost.spentUsd === 0 && rep.cost.capUsd === 20, `the cost estimate: ${rep.cost.estimate.calls} calls ≈ $${rep.cost.estimate.usd} with Haiku (cap $20), spent $0`);
ok(rep.liveRefused?.some((r) => /GARGONA_BACKTEST_APPROVED не задана/.test(r)) && /SYNTHETIC — NOT A RESULT/.test(dry.markdown) && /верхняя граница/.test(dry.markdown) && /мало прогнозов|достаточно/.test(dry.markdown) && !/Steady|uz-edu-ch0/.test(dry.markdown), "the report says why no live run happened, labels synthetic data, names the upper bound, and has no titles or channel ids");
const noisy = await runBacktest({ env: {}, now: NOW, noise: 0.4 });
ok(noisy.report.niches.every((n, i) => n.model.precision <= rep.niches[i].model.precision + 0.05), "a noisy labeller (40% mislabelled) does not do better than the planted labels");

// ------------------------------------------------------------------ money
console.log("— cost and approval");
const [haiku, sonnet, opus] = M.realScaleEstimates();
ok(haiku.usd < sonnet.usd && sonnet.usd < opus.usd && haiku.withinCap && sonnet.withinCap && !opus.withinCap && haiku.pricesAsOf === "2026-10-06", `the real scale (52,000 videos): Haiku ≈ $${haiku.usd}, Sonnet ≈ $${sonnet.usd}, Opus ≈ $${opus.usd} (over the cap)`);
const e1 = M.estimateCost([{ videos: 1000, titleChars: 70 }]);
const e2 = M.estimateCost([{ videos: 2000, titleChars: 70 }]);
ok(e2.inputTokens > 1.9 * e1.inputTokens && e2.calls === 2 * e1.calls && M.estimateCost([{ videos: 10 }], { model: "nonexistent-model" }).knownPrice === false, "the estimate grows with the data; an unknown model is flagged");
ok(!M.parseApproval({}).ok && !M.parseApproval({ GARGONA_BACKTEST_APPROVED: "abc" }).ok && !M.parseApproval({ GARGONA_BACKTEST_APPROVED: "25" }).ok && !M.parseApproval({ GARGONA_BACKTEST_APPROVED: "0" }).ok && M.parseApproval({ GARGONA_BACKTEST_APPROVED: "15" }).usd === 15 && M.parseApproval({ GARGONA_BACKTEST_APPROVED: "7.50" }).usd === 7.5, "the approval parser (on a plain object, never the environment): unset, text, above $20 and 0 refused; 15 and 7.50 accepted");
ok(!("GARGONA_BACKTEST_APPROVED" in process.env) || process.env.GARGONA_BACKTEST_APPROVED === undefined, "this test process has no approval variable");

console.log("— live run refused");
let created = 0;
const trap = { messages: { create: async () => (created++, Promise.reject(new Error("must not be called"))) } };
const r1 = await runBacktest({ live: true, env: {}, now: NOW, client: trap });
ok(r1.status === "refused" && r1.reasons.some((r) => /GARGONA_BACKTEST_APPROVED не задана/.test(r)) && r1.reasons.some((r) => /ANTHROPIC_API_KEY/.test(r)) && r1.reasons.some((r) => /синтетические данные/.test(r)) && created === 0, "live on synthetic data without approval or key: refused with every reason, no call");
const real = [tiny(), { ...tiny(), niche: { id: "tiny2", label: "Tiny 2", lang: "uz" } }];
const r2 = await runBacktest({ datasets: real, live: true, env: { ANTHROPIC_API_KEY: "test-not-a-key" }, now: NOW, client: trap });
ok(r2.status === "refused" && r2.reasons.length === 1 && /не задана/.test(r2.reasons[0]) && created === 0, "live on real-looking data with a key but no approval: refused on the approval alone, no call");
const cli = spawnSync(process.execPath, [path.join(root, "bench", "backtest.mjs"), "--live"], { encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !["GARGONA_BACKTEST_APPROVED", "ANTHROPIC_API_KEY", "HTTP_PROXY", "HTTPS_PROXY"].includes(k))), timeout: 120_000 });
ok(cli.status === 2 && /Живой прогон отклонён/.test(cli.stderr) && /GARGONA_BACKTEST_APPROVED не задана/.test(cli.stderr) && /Ничего не вызвано/.test(cli.stderr), "the CLI: --live without the owner's variable exits 2 and says nothing was called");

console.log("— the live labeller's mechanics on a fake client (no network)");
let calls = 0;
const fakeClient = {
  messages: {
    create: async (req) => {
      calls++;
      const n = (req.messages[0].content.match(/^\d+\. /gm) || []).length;
      return { model: req.model, usage: { input_tokens: 2000, output_tokens: 600 }, content: [{ type: "text", text: `Here: ${JSON.stringify(Array.from({ length: n }, (_, i) => ({ i, f: i % 2 ? "list-of-facts" : "street-quiz" })))}` }] };
    },
  },
};
const meter = new M.SpendMeter(1);
const lm = await M.liveModel({ model: "haiku", meter, client: fakeClient, batch: 10 });
const lab = await lm.label(tiny());
ok(calls === 5 && lab.labels.size === 42 && lab.labels.get("c1-v1") === "list-of-facts" && lab.usage.calls === 5 && meter.spent > 0 && meter.spent < 1, `batches of 10 titles: 5 calls, every video labelled, spend metered ($${meter.spent.toFixed(4)})`);
calls = 0;
const tight = new M.SpendMeter(0.0005);
const stop = await errOf(async () => (await M.liveModel({ model: "haiku", meter: tight, client: fakeClient, batch: 10 })).label(tiny()));
ok(stop instanceof M.BudgetStop && /стоп перед вызовом/.test(stop.message) && tight.spent <= 0.0005 && calls === tight.calls, `the spend meter stops before a call that could cross the approved amount (after ${tight.calls} call(s), $${tight.spent.toFixed(5)} of $0.0005)`);
ok(M.parseLabels('[{"i":0,"f":"ok-label"},{"i":5,"f":"x"},{"i":1,"f":"Bad Label"}]', [{ id: "a" }, { id: "b" }]).size === 1 && M.parseLabels("no json", [{ id: "a" }]).size === 0, "replies are parsed defensively: unknown indices and malformed labels are dropped");
const haikuId = M.MODEL_ALIASES.haiku;
const wEmoji = M.worstCallUsd(haikuId, "", "🎬".repeat(500), 0);
const wLatin = M.worstCallUsd(haikuId, "", "a".repeat(500), 0);
ok(Math.abs(wEmoji / wLatin - (2000 + 64) / (500 + 64)) < 1e-9 && M.worstCallUsd(haikuId, "", "a", 100) > M.worstCallUsd(haikuId, "", "a", 0), "the worst case is a bound, not an estimate: input ≤ the UTF-8 bytes (+64 framing), so 500 emoji count 2,000 tokens (the old chars ÷ 2.5 × 1.5 said 600); every max_tokens of output is counted");
ok(M.replyCost(haikuId, { model: haikuId }, 0.123) === 0.123 && M.replyCost(haikuId, { model: haikuId, usage: {} }, 0.5) === 0.5 && M.replyCost(haikuId, { model: haikuId, usage: { input_tokens: 1000, output_tokens: 0 } }, 99) < 0.01, "a reply without usage is counted at the call's worst case; with usage, at its price");
const noUsage = { messages: { create: async (req) => ({ model: req.model, content: [{ type: "text", text: "[]" }] }) } };
const m0 = new M.SpendMeter(1);
const lab0 = await (await M.liveModel({ model: "haiku", meter: m0, client: noUsage })).label(tiny());
ok(m0.calls === 1 && m0.spent > M.worstCallUsd(haikuId, "", "", 42 * 24 + 200) && lab0.usage.usd === m0.spent && lab0.usage.calls === 1,`a usage-less reply still spends its worst case on the meter ($${m0.spent.toFixed(4)})`);

console.log("— the live run's money across niches (fake client; the approval in a plain object, never the environment)");
calls = 0;
const liveTwo = await runBacktest({ datasets: real, live: true, env: { GARGONA_BACKTEST_APPROVED: "5", ANTHROPIC_API_KEY: "test-not-a-key" }, now: NOW, client: fakeClient });
const nicheUsd = (liveTwo.report?.niches || []).map((n) => n.usage.usd);
const nicheCalls = (liveTwo.report?.niches || []).reduce((a, n) => a + n.usage.calls, 0);
ok(
  liveTwo.status === "done" && liveTwo.report.mode === "live" && nicheUsd.length === 2 && liveTwo.report.cost.spentUsd === liveTwo.meter.spent && Math.abs(nicheUsd[0] + nicheUsd[1] - liveTwo.meter.spent) < 1e-12 && Math.abs(nicheUsd[0] - nicheUsd[1]) < 1e-12 && nicheCalls === liveTwo.meter.calls && calls === liveTwo.meter.calls,
  `two niches: the report's spend is the meter's ($${liveTwo.meter?.spent.toFixed(4)}, ${liveTwo.meter?.calls} calls) and the niches' usage adds up to it ($${nicheUsd.map((x) => x.toFixed(4)).join(" + ")}), never counted twice`,
);
ok(!("GARGONA_BACKTEST_APPROVED" in process.env) && !process.env.ANTHROPIC_API_KEY?.startsWith("test-"), "the approval stayed in the plain object: the process environment has none");

// ------------------------------------------------------------------ CLI
console.log("— CLI");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-backtest-"));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "GARGONA_BACKTEST_APPROVED"));
const est = spawnSync(process.execPath, [path.join(root, "bench", "backtest.mjs"), "--estimate"], { encoding: "utf8", env, timeout: 120_000 });
const run = spawnSync(process.execPath, [path.join(root, "bench", "backtest.mjs"), "--out", out], { encoding: "utf8", env, timeout: 120_000 });
const saved = JSON.parse(fs.readFileSync(path.join(out, "backtest-report.json"), "utf8"));
ok(est.status === 0 && /Оценка: claude-haiku-5-5/.test(est.stdout) && /claude-opus-5-5 ≈ \$/.test(est.stdout), "--estimate prints the estimate and the real scale");
ok(run.status === 0 && saved.schema === "gargona.trends-backtest-report/1" && saved.synthetic && fs.existsSync(path.join(out, "backtest-report.md")) && /# Ретроспективный бэктест трендов/.test(run.stdout), "the default dry run writes backtest-report.json and .md");
fs.rmSync(out, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
