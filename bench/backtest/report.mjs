// The trends backtest report (E12.8): the aggregates we keep after the raw API data is deleted (note 16 §11.1,
// §11.6). Synthetic data is labelled on every line that could be mistaken for a result.
export const SYNTHETIC_LABEL = "SYNTHETIC — NOT A RESULT";
export const REPORT_SCHEMA = "gargona.trends-backtest-report/1";

const f2 = (x) => (x === null || x === undefined ? "—" : x.toFixed(2).replace(".", ","));
const usd = (x) => `$${x < 1 ? x.toFixed(2) : x.toFixed(2).replace(/\.00$/, "")}`;
const n0 = (x) => Number(x).toLocaleString("ru-RU").replace(/ /g, " ");
const ci = (c) => (c ? `[${f2(c[0])}–${f2(c[1])}]` : "[—]");
const plusMinus = (x) => (x === null ? "—" : `${x >= 0 ? "+" : "−"}${f2(Math.abs(x))}`);

/** The JSON report: the niche results, the cost and the mode; no titles, no channel names. */
export function backtestReport({ niches, mode, model, estimate, realScale, spent, approvedUsd, liveRefused = null, at }) {
  const synthetic = niches.some((n) => n.source === "synthetic");
  return { schema: REPORT_SCHEMA, at, synthetic, label: synthetic ? SYNTHETIC_LABEL : null, mode, model, niches, cost: { estimate, realScale, spentUsd: spent, approvedUsd, capUsd: estimate.capUsd }, liveRefused };
}

/** The report for the owner, in Russian. */
export function backtestMarkdown(r) {
  const L = [];
  if (r.synthetic) L.push(`**${SYNTHETIC_LABEL}** — данные выдуманы, разметка из фейковой модели: проверка обвязки, а не качество трендов.`, "");
  L.push(`# Ретроспективный бэктест трендов (E12.8)`, "");
  L.push(`Режим: ${r.mode === "live" ? `живая разметка форматов (${r.model})` : "сухой прогон, фейковая модель (Claude не вызывается)"}. Время отчёта: ${r.at}.`);
  L.push("Правило: форматы с выбросами на нескольких несвязанных каналах за [D − 10 дн., D) → новые входы в [D, D + 28 дн.) наберут медианно ≥ 1,3 своей нормы. Пороги выбраны на первой половине недель, точность — только на второй. Просмотры устоявшиеся, поэтому каждая цифра — **верхняя граница** качества живой ленты (16 §11.1).", "");
  for (const n of r.niches) {
    const tag = n.source === "synthetic" ? ` (${SYNTHETIC_LABEL})` : "";
    L.push(`## Ниша ${n.niche.id}${tag}`);
    L.push(`- роликов ${n0(n.videos)}, с нормой и форматом ${n0(n.used)} (без нормы ${n0(n.noNorm)}, без формата ${n0(n.noLabel)}); форматов ${n.formats}`);
    L.push(`- недель ${n.weeks.all}: подбор ${n.weeks.train} (с ${n.weeks.trainFrom}; ещё ${n.weeks.purged} выброшены — их исход заходит в проверку), проверка ${n.weeks.test} (${n.weeks.testFrom} — ${n.weeks.testTo})`);
    L.push(`- пороги: выброс ≥ ${n.thresholds.outlierMin}× нормы, распространение ≥ ${n.thresholds.spreadMin} (каналы до 50K весят 1,5; одна сеть — один канал); на подборе ${f2(n.thresholds.trainPrecision)} на ${n.thresholds.trainResolved}${n.thresholds.fallback ? " (мало прогнозов на подборе: взят лучший из имеющихся)" : ""}`);
    L.push(`- **модель: точность ${f2(n.model.precision)} ${ci(n.model.ci90)}** — ${n.model.hits} из ${n.model.resolved} проверяемых (прогнозов ${n.model.predictions})`);
    L.push(`- список выбросов: ${f2(n.baselines.outlierList.precision)} ${ci(n.baselines.outlierList.ci90)} (${n.baselines.outlierList.hits} из ${n.baselines.outlierList.resolved}); случайный формат: ${f2(n.baselines.random.precision)} ${ci(n.baselines.random.ci90)} (${n.baselines.random.hits} из ${n.baselines.random.resolved})`);
    L.push(`- прирост: ${plusMinus(n.lift.overOutlierList)} к списку выбросов, ${plusMinus(n.lift.overRandom)} к случайному`);
    L.push(`- ${n.enough ? `прогнозов на проверке достаточно (${n.model.resolved} ≥ 50)` : `**мало прогнозов: ${n.model.resolved} на проверке, нужно ≥ 50 (16 §11.1) — вывода по нише нет**`}`, "");
  }
  const e = r.cost.estimate;
  L.push("## Деньги");
  L.push(`- оценка разметки этих данных: ${e.model}, вызовов ${e.calls}, ${n0(e.inputTokens)} входных и ${n0(e.outputTokens)} выходных токенов ≈ **${usd(e.usd)}** (цены на ${e.pricesAsOf}, запас 10 %; потолок ${usd(e.capUsd)})`);
  L.push(`- реальный масштаб (2 ниши × 250 каналов × 12 мес. ≈ ${n0(52_000)} роликов): ${r.cost.realScale.map((x) => `${x.model} ≈ ${usd(x.usd)}${x.withinCap ? "" : " (выше потолка)"}`).join(" · ")}`);
  L.push(`- потрачено: ${usd(r.cost.spentUsd)}${r.mode === "live" ? ` из одобренных ${usd(r.cost.approvedUsd)}` : " (фейковая модель)"}`);
  if (r.liveRefused) L.push(`- живой прогон не запущен: ${r.liveRefused.join("; ")}`);
  L.push("", "Сырые данные API удаляются в пределах 30 дней; остаются только эти агрегаты (16 §3.5, §11.1). Названий роликов и имён каналов в отчёте нет.");
  return L.join("\n");
}
