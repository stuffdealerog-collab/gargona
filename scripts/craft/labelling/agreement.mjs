// Accuracy and agreement of the labellers on a labelling bundle (plan 18 E1.5; note 17 §10.3, §13):
// each labeller against the truth of the minimal pairs (controls included), per code, and the labellers
// against each other — Cohen's κ for every two of them and Gwet's AC1 for all together (AC1 holds up
// when one answer dominates, as it does on pairs where most sides are clean). With the JSON of a
// minimal-pair run (node test/craft-pairs.mjs --json out.json) the judge joins as one more rater.
//
//   node scripts/craft/labelling/agreement.mjs <key.json> <labels-*.json ...> [--detector out.json] [--json result.json]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const CATEGORIES = ["A", "B", "same"];

/** Cohen's κ of two raters over the items both answered (unsure left out); null without overlap. */
export function cohenKappa(a, b) {
  const items = Object.keys(a).filter((k) => CATEGORIES.includes(a[k]) && CATEGORIES.includes(b[k]));
  if (!items.length) return null;
  const n = items.length;
  const po = items.filter((k) => a[k] === b[k]).length / n;
  const pe = CATEGORIES.reduce((s, c) => s + (items.filter((k) => a[k] === c).length / n) * (items.filter((k) => b[k] === c).length / n), 0);
  return { n, po, kappa: pe >= 1 ? (po >= 1 ? 1 : 0) : (po - pe) / (1 - pe) };
}

/** Gwet's AC1 for several raters (Gwet 2008), over items with at least two answers (unsure left out). */
export function gwetAC1(raters) {
  const items = [...new Set(raters.flatMap((r) => Object.keys(r)))];
  const rows = items.map((k) => CATEGORIES.map((c) => raters.filter((r) => r[k] === c).length)).filter((row) => row.reduce((s, x) => s + x, 0) >= 2);
  if (!rows.length) return null;
  const q = CATEGORIES.length;
  const pa = rows.reduce((s, row) => {
    const r = row.reduce((x, y) => x + y, 0);
    return s + row.reduce((x, rik) => x + (rik * (rik - 1)) / (r * (r - 1)), 0);
  }, 0) / rows.length;
  const pi = CATEGORIES.map((_, c) => rows.reduce((s, row) => s + row[c] / row.reduce((x, y) => x + y, 0), 0) / rows.length);
  const pe = pi.reduce((s, p) => s + p * (1 - p), 0) / (q - 1);
  return { n: rows.length, pa, pe, ac1: pe >= 1 ? 1 : (pa - pe) / (1 - pe) };
}

/** The judge's answer per item from a minimal-pair run: the side whose report carries the pair's code. */
export function detectorAnswers(key, run) {
  const out = {};
  const counted = (r, code) => !!r && r.findings.some((f) => f.code === code && f.severity !== "question" && f.severity !== "unsure" && f.judgement !== "unsure" && !f.intentional);
  for (const [item, k] of Object.entries(key.items)) {
    const clean = run.reports?.[`${k.pair}/clean`];
    const defect = run.reports?.[`${k.pair}/defect`];
    if (!clean || !defect) continue;
    const onDefect = counted(defect, k.code);
    const onClean = counted(clean, k.code);
    // the letter the pair's "defect" file got (for a control: its legitimate variant)
    const defectLetter = k.defectFile ?? k.defectSide ?? "A";
    const cleanLetter = defectLetter === "A" ? "B" : "A";
    out[item] = onDefect && !onClean ? defectLetter : onClean && !onDefect ? cleanLetter : "same";
  }
  return out;
}

export function agreement(key, labelFiles, run = null) {
  const truth = Object.fromEntries(Object.entries(key.items).map(([k, v]) => [k, v.expect]));
  const people = labelFiles.filter((l) => l.bundle === key.bundle).map((l) => ({ name: l.labeller, role: l.role, answers: Object.fromEntries(Object.entries(l.answers).map(([k, a]) => [k, a.answer])), raw: l.answers }));
  const rows = people.map((p) => {
    const items = Object.keys(truth).filter((k) => p.answers[k]);
    const sure = items.filter((k) => CATEGORIES.includes(p.answers[k]));
    const right = sure.filter((k) => p.answers[k] === truth[k]);
    const controls = sure.filter((k) => key.items[k].control);
    const secs = items.map((k) => p.raw[k].seconds || 0);
    return { name: p.name, role: p.role, answered: items.length, unsure: items.length - sure.length, accuracy: sure.length ? right.length / sure.length : null, controls: controls.length ? controls.filter((k) => p.answers[k] === truth[k]).length / controls.length : null, medianSeconds: secs.length ? secs.sort((a, b) => a - b)[Math.floor(secs.length / 2)] : null };
  });
  const perCode = {};
  for (const [item, k] of Object.entries(key.items)) {
    const id = k.code.split(".")[0];
    const s = (perCode[id] ||= { items: 0, answers: 0, right: 0 });
    s.items++;
    for (const p of people) if (CATEGORIES.includes(p.answers[item])) (s.answers++, (s.right += p.answers[item] === truth[item] ? 1 : 0));
  }
  for (const s of Object.values(perCode)) s.accuracy = s.answers ? s.right / s.answers : null;
  const pairs = [];
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) pairs.push({ a: people[i].name, b: people[j].name, ...cohenKappa(people[i].answers, people[j].answers) });
  const humans = gwetAC1(people.map((p) => p.answers));
  let judge = null;
  if (run) {
    const det = detectorAnswers(key, run);
    const sure = Object.keys(det);
    judge = {
      accuracy: sure.length ? sure.filter((k) => det[k] === truth[k]).length / sure.length : null,
      kappa: people.map((p) => ({ with: p.name, ...cohenKappa(det, p.answers) })),
      ac1WithJudge: gwetAC1([...people.map((p) => p.answers), det]),
    };
  }
  return { bundle: key.bundle, items: Object.keys(truth).length, labellers: rows, perCode, kappa: pairs, ac1: humans, judge };
}

// ---------------------------------------------------------------- CLI
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(n) ? args.splice(args.indexOf(n), 2)[1] : null);
  const det = opt("--detector");
  const jsonOut = opt("--json");
  const [keyFile, ...labels] = args;
  if (!keyFile || !labels.length) {
    console.error("usage: node scripts/craft/labelling/agreement.mjs <key.json> <labels-*.json ...> [--detector craft-pairs.json] [--json out.json]");
    process.exit(2);
  }
  const read = (f) => JSON.parse(fs.readFileSync(path.resolve(f), "utf8"));
  const key = read(keyFile);
  const files = labels.map(read);
  const other = files.filter((l) => l.bundle !== key.bundle);
  if (other.length) console.log(`! ${other.length} file(s) of another bundle left out: ${other.map((l) => l.labeller).join(", ")}`);
  const r = agreement(key, files, det ? read(det) : null);
  const pct = (x) => (x == null ? "—" : `${(x * 100).toFixed(0)} %`);
  console.log(`bundle ${r.bundle}: ${r.items} items, ${r.labellers.length} labeller(s)`);
  for (const l of r.labellers) console.log(`  ${l.name.padEnd(20)} ${l.role.padEnd(7)} answered ${l.answered}, unsure ${l.unsure}, accuracy ${pct(l.accuracy)}, controls ${pct(l.controls)}, median ${l.medianSeconds ?? "—"} s per item`);
  console.log("  per code:", Object.entries(r.perCode).map(([c, s]) => `${c} ${pct(s.accuracy)} (${s.answers})`).join(", "));
  for (const k of r.kappa) console.log(`  κ ${k.a} × ${k.b}: ${k.kappa == null ? "—" : k.kappa.toFixed(2)} (agreement ${pct(k.po)}, n ${k.n ?? 0})`);
  console.log(`  AC1 of the labellers: ${r.ac1 ? r.ac1.ac1.toFixed(2) : "—"} (n ${r.ac1?.n ?? 0})`);
  if (r.judge) console.log(`  judge: accuracy ${pct(r.judge.accuracy)}; κ with ${r.judge.kappa.map((k) => `${k.with} ${k.kappa == null ? "—" : k.kappa.toFixed(2)}`).join(", ")}; AC1 with the judge ${r.judge.ac1WithJudge ? r.judge.ac1WithJudge.ac1.toFixed(2) : "—"}`);
  if (jsonOut) fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(r, null, 1));
}
