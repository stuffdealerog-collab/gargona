// The G4 report (README §8) from the template docs/bench/templates/g4-report.md: the score of the blind
// ratings (score.mjs), Vendi Score (series vendi), and the run logs of the series (cost, time, versions,
// deviations, typography, the critic's codes). Pure: the caller reads the files. Sections 12–13 (the other
// G4 conditions and the conclusion) are left to people.
import fs from "node:fs";
import path from "node:path";
import { median } from "./stats.mjs";
import { G4_MAX_LOSSES, STAGE1_MIN_WINS, STAGE1_N } from "./score.mjs";
import { repoRoot } from "./profiles.mjs";

export const TEMPLATE = path.join(repoRoot, "docs", "bench", "templates", "g4-report.md");
/** The label of a dry run's report (bench dry-run): in the title, under it, in the note and at the end. */
export const SYNTHETIC_LABEL = "SYNTHETIC — NOT G4";
const SIGS = ["all", "edit", "motion", "sound"];

const yes = (b) => (b == null ? "открыто" : b ? "да" : "нет");
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : "—");
const f1 = (x) => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toString() : "—");
const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)} %` : "—");
const short = (h) => (h ? String(h).replace(/^sha256:/, "").slice(0, 12) : "—");
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

/** Runs of the report: [{ side, brief, verdict, run, wall, attempts }] — the final attempt of each slot. */
function bySide(runs, side) {
  return runs.filter((r) => r.side === side);
}

function costSection(runs, sides) {
  const rows = sides.map((side) => {
    const rs = bySide(runs, side).filter((r) => r.run);
    const u = (k) => median(rs.map((r) => r.run.usage?.[k]).filter((x) => Number.isFinite(x)));
    const n = (k) => rs.filter((r) => Number.isFinite(r.run.usage?.[k])).length;
    const replies = median(rs.map((r) => (Array.isArray(r.run.replies) ? r.run.replies.length : null)).filter((x) => Number.isFinite(x)));
    return [side, String(rs.length), f1(median(rs.map((r) => r.wall).filter((x) => Number.isFinite(x)))), Number.isFinite(u("costUsdEquivalent")) ? `$${u("costUsdEquivalent").toFixed(2)} (${n("costUsdEquivalent")})` : "—", f1(u("inputTokens")), f1(u("outputTokens")), f1(u("cacheRead")), f1(u("turns")), f1(replies)];
  });
  return table(["Среда", "Прогонов", "Минут (медиана)", "$-эквивалент (медиана, n)", "Вход, токены", "Выход, токены", "Чтение кэша", "Ходов", "Реплик оператора"], rows) + "\n\nМедианы по последним попыткам слотов; поле без данных — «—» (журнал usage не заполнен).";
}

function typographySection(runs, sides) {
  const rows = sides.map((side) => {
    const rs = bySide(runs, side).filter((r) => r.run && r.verdict === "delivered");
    const withFonts = rs.filter((r) => Array.isArray(r.run.files?.fonts) && r.run.files.fonts.some((f) => String(f?.family ?? "").trim()));
    const inter = withFonts.filter((r) => r.run.files.fonts.some((f) => /^inter\b/i.test(String(f?.family ?? "").trim())));
    // the operator's field (logging.md §1: typography.fallbackGlyphs); older logs kept it under measures.typography
    const glyphsOf = (run) => {
      if (Number.isFinite(run.typography?.fallbackGlyphs)) return run.typography.fallbackGlyphs;
      const m = (Array.isArray(run.measures) ? run.measures : [run.measures]).map((x) => x?.typography?.fallbackGlyphs).filter((x) => Number.isFinite(x));
      return m.length ? m.reduce((a, b) => a + b, 0) : null;
    };
    const glyphs = rs.map((r) => glyphsOf(r.run)).filter((x) => Number.isFinite(x));
    return [side, String(rs.length), withFonts.length ? `${inter.length} из ${withFonts.length} (${pct(inter.length / withFonts.length)})` : "не записано", glyphs.length ? `${glyphs.reduce((a, b) => a + b, 0)} (проверено ${glyphs.length})` : "не измерено"];
  });
  return table(["Среда", "Сданных роликов", "Inter в заголовках или субтитрах", "Запасные глифы"], rows) + "\n\nЦель E18.1: 0 запасных глифов на 30 брифах; доля Inter у Gargona не выше, чем у Claude Code (logging.md §3). Шрифты — `files.fonts` журнала, глифы — `typography.fallbackGlyphs`.";
}

function criticSection(runs, sides) {
  const codes = new Set();
  const per = {};
  let measured = 0;
  for (const side of sides) {
    per[side] = {};
    for (const r of bySide(runs, side)) {
      const m = r.run?.measures;
      const list = Array.isArray(m) ? m : m ? [m] : [];
      for (const x of list) {
        if (x?.defectsV0?.status !== "ok") continue;
        measured++;
        for (const c of new Set(x.defectsV0.findings.map((f) => f.code))) {
          codes.add(c);
          per[side][c] = (per[side][c] ?? 0) + 1;
        }
      }
    }
  }
  if (!measured) return "Коды критика v0 (E1.2): не измерены — замеры без `--craft` или сборка `dist/main/craft` не собрана.";
  return "Коды критика v0 (E1.2): число роликов, где код найден хотя бы раз.\n\n" + table(["Код", ...sides], [...codes].sort().map((c) => [c, ...sides.map((s) => String(per[s][c] ?? 0))]));
}

function vendiSection(vendi, primary, baseline) {
  if (!vendi) return "Vendi Score не посчитан (`node bench/bench.mjs series vendi --name <серия>`): условие G4 «разнообразие не ниже» открыто.";
  const g = vendi.groups ?? {};
  const lines = [table(["Подпись", primary, baseline], SIGS.map((s) => [s, f3(g[primary]?.scores?.[s]), f3(g[baseline]?.scores?.[s])]))];
  lines.push("", `Спецификация ${vendi.spec ?? "—"}, ядро h = ${vendi.bandwidth ?? "—"}, q = ${vendi.q ?? "—"}; роликов: ${primary} ${g[primary]?.n ?? 0}, ${baseline} ${g[baseline]?.n ?? 0}; полное покрытие признаков у обеих сред: ${vendi.coverageParity === true ? "да" : "нет"}.`);
  if (vendi.sample === "paired") {
    const ref = vendi.reference?.groups ?? {};
    lines.push(`Выборка — брифы, которые сдали обе среды (${vendi.pairedBriefs?.length ?? 0}; равное n, vendi.md §4). Справочно по всем сданным: ${primary} ${f3(ref[primary]?.scores?.all)} (n ${ref[primary]?.n ?? 0}), ${baseline} ${f3(ref[baseline]?.scores?.all)} (n ${ref[baseline]?.n ?? 0})${vendi.reference?.briefsOnlyOneSide?.length ? `; сдала одна среда: ${vendi.reference.briefsOnlyOneSide.join(", ")}` : ""}.`);
  } else lines.push("**Выборка не парная** (отчёт Vendi до правила равных выборок): число для G4 нужно пересчитать `series vendi`.");
  if (vendi.blocked?.length) lines.push(`Не вошли (исход не подтверждён или флаги протокола, --partial): ${vendi.blocked.join("; ")}.`);
  const ex = Object.entries(vendi.excluded ?? {}).flatMap(([s, fs_]) => Object.entries(fs_).map(([f, c]) => `${s}.${f} (${c.measured}/${c.of})`));
  if (ex.length) lines.push(`Выпали из подсчёта (измерены не у всех роликов): ${ex.join(", ")}.`);
  if (vendi.byGroup) {
    const keys = Object.keys(vendi.byGroup).sort();
    const groups = [...new Set(keys.map((k) => k.split(" · ")[1]))].sort();
    lines.push("", "По группам брифов («all»):", "", table(["Группа", primary, baseline], groups.map((gr) => [gr, f3(vendi.byGroup[`${primary} · ${gr}`]?.scores?.all), f3(vendi.byGroup[`${baseline} · ${gr}`]?.scores?.all)])));
  }
  if (vendi.unmeasured?.length) lines.push("", `Не измерены и в подсчёт не вошли: ${vendi.unmeasured.join("; ")}.`);
  return lines.join("\n");
}

function versionsSection(series, runs) {
  const uniq = (xs) => [...new Set(xs.filter((x) => x != null && String(x).trim() !== ""))];
  const all = runs.filter((r) => r.run);
  const commits = (side) => uniq(bySide(all, side).map((r) => r.run.versions?.gargona?.commit));
  const rows = [];
  for (const side of series.sides) if (side !== "claude-code") rows.push([`Сборка Gargona (${side})`, commits(side).join(", ") || "не записана"]);
  if (series.freeze?.build) rows.push(["Сборка A в freeze серии (мозг)", series.freeze.build]);
  rows.push(["Claude Code", uniq(all.map((r) => r.run.versions?.claudeCode)).join(", ") || "—"]);
  rows.push(["Модель и effort", `${uniq(all.map((r) => r.run.versions?.model)).join(", ") || "—"} · ${uniq(all.map((r) => r.run.versions?.effort)).join(", ") || "—"}`]);
  const fz = series.freeze ?? {};
  rows.push(["Гайды v2 (skills/)", Object.entries(fz.guides ?? {}).map(([k, v]) => `${k} ${short(v)}`).join(", ") || "—"]);
  if (series.kind === "asis") rows.push(["Гайды v1 (guides-v1)", Object.entries(fz.guidesV1 ?? {}).map(([k, v]) => `${k} ${short(v)}`).join(", ") || "—"]);
  const prof = uniq(all.map((r) => JSON.stringify(r.run.versions?.profileSkills ?? {})));
  rows.push(["Навыки `gargona-*` в профилях", prof.length === 1 ? (prof[0] === "{}" ? "нет (B, C)" : "одинаковые во всех прогонах") : `${prof.length} разных наборов — см. run.json`]);
  rows.push(["allowlist.json", short(fz.allowlist)], ["rubric.md", short(fz.rubric)], ["briefs.md", short(fz.briefs)], ["Протокол (README)", short(fz.protocol)]);
  if (series.sources) rows.push(["Пакет исходников (sources.json)", short(series.sources.manifestSha256)]);
  if (series.approval) rows.push([series.synthetic ? "Разрешение (bench dry-run, не владелец)" : "«Да» владельца", `${series.approval.runs} прогонов, ${series.approval.approvedAt} (${short(series.approval.sha256)})`]);
  if (series.carryOver) rows.push(["Пилот в зачёте", series.carryOver.ok ? `да: ${series.carryOver.briefs.join(", ")}${series.carryOver.accepted?.length ? ` (принято несмотря на изменения: ${series.carryOver.accepted.join(", ")})` : ""}` : `нет: ${series.carryOver.reasons.join("; ")}`]);
  return table(["Что", "Версия"], rows);
}

function deviationsSection(status, runs) {
  const lines = [];
  for (const r of runs) {
    for (const d of r.run?.deviations ?? []) lines.push(`- ${r.brief} ${r.side} (${r.runId}): ${d}`);
  }
  for (const row of status?.rows ?? []) {
    if (row.attempts > 1) lines.push(`- ${row.brief} ${row.side}: ${row.attempts} попытки (${row.slot}); итог — ${row.verdict}`);
    if (row.decision) lines.push(`- ${row.brief} ${row.side}: решение владельца после второго сбоя инфраструктуры — «${row.decision}» (approval.json → decisions)`);
    if (row.verdict === "lost" || row.verdict === "no-deliverable") lines.push(`- ${row.brief} ${row.side}: ${row.verdict === "lost" ? (row.decision ? "проигран по решению владельца" : "проигран: повторное скачивание с площадки (README §2.3)") : "нет итогового файла к лимиту — проигрыш среды"}`);
    for (const f of row.flags) lines.push(`- ${row.brief} ${row.side}: ${f}`);
  }
  for (const f of status?.seriesFlags ?? []) lines.push(`- серия: ${f}`);
  return lines.length ? lines.join("\n") : "Отклонений не записано.";
}

/** Build the report. `runs`: [{ slot, brief, side, verdict, runId, run, wall }] (seriesRuns). */
export function g4Report({ series, status = null, score, vendi = null, runs = [], keySha256 = null, template = fs.readFileSync(TEMPLATE, "utf8"), now = new Date().toISOString() }) {
  const p = score.primary;
  const b = score.baseline;
  const s = score.score;
  const sens = score.sensitivity ?? {};
  // G4 is defined on the 30 briefs of the main series: a pilot, «как было», variant C or a partial series gets
  // its score, never a G4 verdict (score.mjs checks n, the report checks the kind too)
  // a dry run on made-up data (bench dry-run) is never G4, whatever its kind and n: anything synthetic — the
  // series, the score or Vendi — labels the whole report
  const synthetic = Boolean(series.synthetic || score.synthetic || vendi?.synthetic);
  const applicable = !synthetic && series.kind === "main" && s.n === STAGE1_N && score.g4.applicable !== false;
  const na = "не применимо";
  const triple = (t) => (t ? `${t.W} / ${t.L} / ${t.T}${applicable && t.g4LossesOk != null ? ` (проигрышей ≤ ${G4_MAX_LOSSES}: ${yes(t.g4LossesOk)})` : ""}` : "—");
  const notes = [];
  if (synthetic) notes.push(`**${SYNTHETIC_LABEL}.** Сухой прогон скриптов серии, протокола и Vendi на выдуманных данных: прогонов Claude не было, листы оценщиков, время, токены и подписи сгенерированы. Числа ничего не говорят о Gargona; G4 без чисел настоящей серии читается как «хуже» (13 №362).`);
  else if (!applicable) notes.push(`**G4 не применимо** (серия ${series.kind}, брифов: ${s.n}): счёт справочный; ворота G4 и этапа 1 считаются только по ${STAGE1_N} брифам основной серии.`);
  if (score.g4.note) notes.push(`G4: ${score.g4.note}.`);
  if (score.errors?.length) notes.push("Ошибки в листах (G4 и этап 1 открыты, пока их не исправят):", ...score.errors.map((e) => `- ${e}`));
  const fields = {
    reportKind: synthetic ? `(${SYNTHETIC_LABEL})` : applicable ? "к G4" : `серии ${series.kind} (G4 не применимо)`,
    title: `${p} против ${b}`,
    series: series.name,
    kind: series.what ?? series.kind,
    generated: `собран ${now.slice(0, 10)}`,
    primary: p,
    baseline: b,
    briefs: String(s.n),
    raters: (score.raters ?? []).join(", ") || "—",
    keySha: keySha256 ?? "—",
    maxLosses: String(G4_MAX_LOSSES),
    stage1Wins: String(STAGE1_MIN_WINS),
    scoreRow: `| ${s.W} | ${s.L} | ${s.T} | ${s.n} | ${applicable ? yes(score.g4.lossesOk) : na} | ${applicable ? yes(score.g4.vendi?.ok) : na} | ${applicable ? yes(score.g4.pass) : na} | ${applicable ? yes(score.stage1.pass) : na} | ${Number.isFinite(score.stage1.pSignTest) ? score.stage1.pSignTest.toFixed(3) : "—"} |`,
    g4Note: notes.length ? notes.join("\n") : "Листы без ошибок.",
    byGroup: table(["Группа", "W", "L", "T"], Object.entries(score.byGroup ?? {}).sort(([x], [y]) => x.localeCompare(y)).map(([g, t]) => [g, String(t.W), String(t.L), String(t.T)])),
    byRater: table(["Оценщик", "W", "L", "T", `Проигрышей ≤ ${G4_MAX_LOSSES}`], Object.entries(score.byRater ?? {}).map(([r, t]) => [r, String(t.W), String(t.L), String(t.T), applicable ? yes(t.g4LossesOk) : na])),
    agreement: `Согласие оценщиков по Q0 (Gwet AC1): ${f3(score.agreement?.gwetAC1)}. Доля выборов ролика, показанного первым: ${pct(score.positionBias?.shownFirstShare)} из ${score.positionBias?.votes ?? 0} решённых голосов (ожидаем около половины).`,
    dimensions: table(["Измерение", "W", "L", "T"], Object.entries(score.dimensions ?? {}).map(([d, t]) => [d, String(t.W), String(t.L), String(t.T)])),
    defects: "Брак Q8 (отметки оценщиков, сумма по всем листам):\n\n" + table(["Код", p, b], [...new Set([...Object.keys(score.defects?.[p] ?? {}), ...Object.keys(score.defects?.[b] ?? {})])].sort().map((c) => [c, String(score.defects?.[p]?.[c] ?? 0), String(score.defects?.[b]?.[c] ?? 0)])),
    critic: criticSection(runs, [p, b]),
    vendi: vendiSection(vendi, p, b),
    typography: typographySection(runs, [p, b]),
    cost: costSection(runs, [p, b]),
    deviations: deviationsSection(status, runs),
    versions: versionsSection(series, runs),
    sensitivity: [`Основной счёт: ${triple({ ...s, g4LossesOk: score.g4.lossesOk })}.`, `Без владельца: ${triple(sens.withoutOwner)}.`, `Только lang_ok = yes: ${triple(sens.langOkOnly)}.`, `Только уверенные голоса (Q9 = 3): ${triple(score.confidentOnly)}.`, (() => {
      if (!applicable) return "Порог проигрышей G4 к этой серии не применяется.";
      const flips = [sens.withoutOwner, sens.langOkOnly].filter((t) => t && t.g4LossesOk !== score.g4.lossesOk);
      return flips.length ? "**Вывод по проигрышам меняется в срезе — это пишется рядом с основным результатом (rubric §4 п. 6).**" : "Вывод по проигрышам в срезах не меняется.";
    })()].join("\n"),
    briefTable: table(["Бриф", "Пара", "Голоса", "Вердикт", "Итог"], Object.entries(score.briefs ?? {}).sort(([x], [y]) => x.localeCompare(y, "en", { numeric: true })).map(([id, v]) => [id, v.pair ?? "—", v.votes?.length ? v.votes.join(" ") : v.verdict === "auto" ? `не показана (нет файла: ${(v.missing ?? []).join(", ")})` : "—", v.verdict, v.result])),
  };
  let out = template.replace(/<!--[\s\S]*?-->\n?/g, (m) => (/Шаблон отчёта/.test(m) ? "" : m));
  out = out.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in fields ? fields[k] : m));
  const left = out.match(/\{\{\w+\}\}/g);
  if (left) throw new Error(`report template: unfilled fields ${[...new Set(left)].join(", ")}`);
  // the label stands right under the title too, and closes the report: a page torn out of it still says so
  if (synthetic) {
    const banner = `> **${SYNTHETIC_LABEL}** — сухой прогон на выдуманных данных, не отчёт к G4.`;
    out = out.replace(/^(# .*\n)/, `$1\n${banner}\n`);
    out = `${out.replace(/\n*$/, "\n")}\n${banner}\n`;
  }
  return out;
}
