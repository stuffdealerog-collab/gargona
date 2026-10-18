#!/usr/bin/env node
// The retrospective trends backtest (E12.8, note 16 §11.1): docs/bench/BACKTEST.md.
//
//   node bench/backtest.mjs                         dry run: two synthetic niches, the fake labeller, no Claude
//   node bench/backtest.mjs --estimate [--dataset F]... [--model haiku|sonnet|opus]
//                                                   the cost of labelling (and of the real scale), nothing else
//   node bench/backtest.mjs --dataset A.json --dataset B.json [--model haiku] [--out DIR] [--json]
//                                                   the backtest on collected data with the fake labeller
//   node bench/backtest.mjs --live --dataset A.json --dataset B.json [--model haiku] [--out DIR]
//                                                   formats labelled by Claude. Refused unless the OWNER has set
//                                                   GARGONA_BACKTEST_APPROVED=<USD, at most 20> after his «да»
//                                                   with the amount, the estimate fits it, ANTHROPIC_API_KEY is
//                                                   set and the datasets are real. Agents never set the variable.
// Options: --noise 0.1 (the fake labeller mislabels that share), --seed S (bootstrap and baselines).
// Exit codes: 0 done, 1 error, 2 refused.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateDataset, DatasetError } from "./backtest/dataset.mjs";
import { SYNTHETIC_NICHES, syntheticNiche } from "./backtest/synth.mjs";
import { backtestNiche } from "./backtest/engine.mjs";
import { estimateCost, realScaleEstimates, liveGate, liveModel, fakeModel, SpendMeter, BudgetStop } from "./backtest/model.mjs";
import { backtestReport, backtestMarkdown } from "./backtest/report.mjs";

export async function runBacktest({ datasets = null, model = "haiku", live = false, estimateOnly = false, noise = 0, seed = "backtest", env = process.env, now = new Date().toISOString(), client = null } = {}) {
  const raw = datasets && datasets.length ? datasets : SYNTHETIC_NICHES.map((s) => syntheticNiche(s));
  const clean = raw.map((d) => validateDataset(d, { now }));
  const estimate = estimateCost(clean, { model });
  const realScale = realScaleEstimates();
  if (estimateOnly) return { status: "estimate", estimate, realScale };
  let labeller;
  let meter = null;
  let liveRefused = null;
  if (live) {
    const gate = liveGate({ datasets: clean, estimate, env });
    if (!gate.ok) return { status: "refused", reasons: gate.reasons, estimate, realScale };
    meter = new SpendMeter(gate.approvedUsd);
    labeller = await liveModel({ model, meter, client, apiKey: env.ANTHROPIC_API_KEY });
  } else {
    labeller = fakeModel({ noise, seed });
    const gate = liveGate({ datasets: clean, estimate, env });
    liveRefused = gate.ok ? null : gate.reasons;
  }
  const niches = [];
  let spent = 0;
  for (const d of clean) {
    let out;
    try {
      out = await labeller.label(d);
    } catch (e) {
      if (e instanceof BudgetStop) return { status: "budget_stop", reason: e.message, spent: meter?.spent ?? 0, estimate, realScale };
      throw e;
    }
    spent += out.usage.usd;
    niches.push({ ...backtestNiche(d, out.labels, { seed }), dropped: d.dropped, usage: out.usage });
  }
  // Live, the meter is the one record of money spent (what the owner reconciles with Anthropic's billing).
  if (meter) spent = meter.spent;
  const report = backtestReport({ niches, mode: live ? "live" : "dry-run", model: live ? estimate.model : "fake", estimate, realScale, spent, approvedUsd: meter?.limit ?? null, liveRefused, at: now });
  return { status: "done", report, markdown: backtestMarkdown(report), meter: meter ? { spent: meter.spent, calls: meter.calls } : null };
}

function parseArgs(argv) {
  const o = { datasets: [], model: "haiku", live: false, estimate: false, json: false, out: null, noise: 0, seed: "backtest" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--dataset") o.datasets.push(next());
    else if (a === "--model") o.model = next();
    else if (a === "--out") o.out = next();
    else if (a === "--noise") o.noise = Number(next());
    else if (a === "--seed") o.seed = next();
    else if (a === "--live") o.live = true;
    else if (a === "--estimate") o.estimate = true;
    else if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return o;
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  if (o.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).slice(1, 16).map((l) => l.slice(3)).join("\n"));
    return;
  }
  let datasets = null;
  try {
    datasets = o.datasets.length ? o.datasets.map((f) => JSON.parse(fs.readFileSync(path.resolve(f), "utf8"))) : null;
    const r = await runBacktest({ datasets, model: o.model, live: o.live, estimateOnly: o.estimate, noise: o.noise, seed: o.seed });
    if (r.status === "estimate") {
      console.log(o.json ? JSON.stringify(r, null, 1) : `Оценка: ${r.estimate.model}, ${r.estimate.calls} вызовов, ≈ $${r.estimate.usd} (потолок $${r.estimate.capUsd})\nРеальный масштаб: ${r.realScale.map((x) => `${x.model} ≈ $${x.usd}`).join(" · ")}`);
      return;
    }
    if (r.status === "refused") {
      console.error(`Живой прогон отклонён:\n- ${r.reasons.join("\n- ")}\nОценка: ${r.estimate.model} ≈ $${r.estimate.usd}. Ничего не вызвано.`);
      process.exit(2);
    }
    if (r.status === "budget_stop") {
      console.error(`Остановлено счётчиком расходов: ${r.reason}`);
      process.exit(2);
    }
    if (o.out) {
      fs.mkdirSync(path.resolve(o.out), { recursive: true });
      fs.writeFileSync(path.join(path.resolve(o.out), "backtest-report.json"), JSON.stringify(r.report, null, 1));
      fs.writeFileSync(path.join(path.resolve(o.out), "backtest-report.md"), r.markdown + "\n");
    }
    console.log(o.json ? JSON.stringify(r.report, null, 1) : r.markdown);
  } catch (e) {
    console.error(e instanceof DatasetError ? `Данные: ${e.message}` : e.stack || e.message);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
