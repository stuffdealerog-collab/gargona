/**
 * Import the legal texts that stream 2 writes in docs/legal (E9.3 offer and policy, R0.6 «Регионы и
 * сторонние сервисы») into the site's drafts (src/content/legal/<locale>.ts):
 *
 *   npm run legal:import                 # ../docs/legal → src/content/legal
 *   npm run legal:import -- --check      # parse and report, write nothing
 *   npm run legal:import -- --src DIR --out DIR --date 2026-11-01
 *
 * Input: one Markdown file per document and language, `<doc>.<locale>.md`, doc ∈ offer | privacy | refunds,
 * locale ∈ ru | uz | en:
 *
 *   # Title
 *   One paragraph: the summary under the title.
 *   ## Section title {#section-id}
 *   A paragraph. Text in [square brackets] stays a placeholder the owner fills in.
 *   - a list item
 *   - another item
 *
 * Every section needs an explicit {#id}: the three languages must have the same sections in the same order
 * (test/marketing.test.ts checks it, and the Hub links /legal/privacy#youtube). A document present in some
 * languages only is refused; documents that are absent everywhere keep their current text.
 */
import fs from "node:fs";
import path from "node:path";
import { LEGAL } from "../src/content/legal/index.ts";
import { LEGAL_DOCS, type LegalBlock, type LegalDoc, type LegalDocId, type LegalSection } from "../src/content/legal/types.ts";
import { args, ROOT } from "./cli.ts";

const LOCALES = ["ru", "uz", "en"] as const;
type Loc = (typeof LOCALES)[number];

export class LegalImportError extends Error {}

/** Parse one document. Throws LegalImportError with the file and line on bad structure. */
export function parseLegalMarkdown(text: string, file = "input"): LegalDoc {
  // docs/legal (stream 2) opens each file with a multi-line editor's comment and quotes the summary («> …»).
  // A comment is blanked line by line so the line numbers in errors stay right.
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""))
    .split("\n");
  let title = "";
  let summary = "";
  const sections: LegalSection[] = [];
  let current: LegalSection | null = null;
  let para: string[] = [];
  let list: string[] | null = null;
  const fail = (n: number, msg: string): never => {
    throw new LegalImportError(`${file}:${n + 1}: ${msg}`);
  };
  const flush = () => {
    if (para.length) {
      const p = para.join(" ").trim();
      if (current) current.body.push(p);
      else if (!summary) summary = p;
      else summary = `${summary} ${p}`;
      para = [];
    }
    if (list && current) current.body.push({ list });
    list = null;
  };
  lines.forEach((raw, n) => {
    const line = raw.trimEnd();
    if (/^<!--.*-->$/.test(line.trim())) return;
    if (line.startsWith("# ")) {
      if (title) fail(n, "a second «# title»");
      title = line.slice(2).trim();
      return;
    }
    if (line.startsWith("## ")) {
      flush();
      const m = /^##\s+(.+?)\s*\{#([a-z0-9][a-z0-9-]{0,40})\}\s*$/.exec(line);
      if (!m) fail(n, "a section needs an explicit id: «## Title {#section-id}»");
      if (sections.some((s) => s.id === m![2])) fail(n, `duplicate section id «${m![2]}»`);
      current = { id: m![2], title: m![1], body: [] };
      sections.push(current);
      return;
    }
    if (/^#{3,}\s/.test(line)) fail(n, "only «#» and «##» headings are supported");
    if (/^>\s?/.test(line)) {
      // «> …» under the title is the summary; under a section it is an editor's note, not shown on the site.
      if (!current) para.push(line.replace(/^>\s?/, "").trim());
      return;
    }
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) {
      if (!current) fail(n, "a list before the first section");
      if (para.length) {
        current!.body.push(para.join(" ").trim());
        para = [];
      }
      list ??= [];
      list.push(item[1].trim());
      return;
    }
    if (!line.trim()) {
      flush();
      return;
    }
    if (list) flush();
    para.push(line.trim());
  });
  flush();
  if (!title) throw new LegalImportError(`${file}: no «# title»`);
  if (!summary) throw new LegalImportError(`${file}: no summary paragraph under the title`);
  if (!sections.length) throw new LegalImportError(`${file}: no «## section {#id}»`);
  for (const s of sections) if (!s.body.length) throw new LegalImportError(`${file}: section «${s.id}» is empty`);
  return { title, summary, sections };
}

/**
 * The file of one document in one language: `<doc>.<locale>.md`, or `<locale>/<doc>.md` (the layout stream 2
 * keeps in docs/legal since sprint 2).
 */
function legalFile(dir: string, doc: LegalDocId, l: Loc): string {
  const flat = path.join(dir, `${doc}.${l}.md`);
  const nested = path.join(dir, l, `${doc}.md`);
  return fs.existsSync(flat) || !fs.existsSync(nested) ? flat : nested;
}

/** Read every `<doc>.<locale>.md` (or `<locale>/<doc>.md`) in `dir`; check that the languages agree. */
export function readLegalDir(dir: string): Partial<Record<LegalDocId, Record<Loc, LegalDoc>>> {
  const out: Partial<Record<LegalDocId, Record<Loc, LegalDoc>>> = {};
  for (const doc of LEGAL_DOCS) {
    const files = LOCALES.map((l) => legalFile(dir, doc, l));
    const present = files.filter((f) => fs.existsSync(f));
    if (!present.length) continue;
    if (present.length !== LOCALES.length) throw new LegalImportError(`${doc}: found ${present.map((f) => path.basename(f)).join(", ")} — all of ru, uz, en are needed`);
    const set = Object.fromEntries(LOCALES.map((l, i) => [l, parseLegalMarkdown(fs.readFileSync(files[i], "utf8"), path.basename(files[i]))])) as Record<Loc, LegalDoc>;
    const ids = (d: LegalDoc) => d.sections.map((s) => s.id).join(",");
    for (const l of LOCALES) if (ids(set[l]) !== ids(set.ru)) throw new LegalImportError(`${doc}.${l}.md: sections ${ids(set[l])} differ from ru: ${ids(set.ru)}`);
    const texts = (s: LegalSection) => [s.title, ...s.body.flatMap((b) => (typeof b === "string" ? [b] : b.list))];
    const count = (s: LegalSection) => texts(s).reduce((n, x) => n + (x.match(/\[[^\]]+\]/g) ?? []).length, 0);
    set.ru.sections.forEach((s, i) => {
      for (const l of LOCALES) if (count(set[l].sections[i]) !== count(s)) throw new LegalImportError(`${doc}.${l}.md: section «${s.id}» has a different number of [placeholders] than ru`);
    });
    out[doc] = set;
  }
  return out;
}

const NAMES: Record<Loc, string> = { ru: "legalRu", uz: "legalUz", en: "legalEn" };
const HEADERS: Record<Loc, string> = {
  ru: "Юридические документы, русский текст. ЧЕРНОВИК: проверяет и утверждает владелец сервиса с юристом.",
  uz: "Yuridik hujjatlar, oʻzbekcha matn. QORALAMA: xizmat egasi yurist bilan tekshiradi va tasdiqlaydi.",
  en: "Legal documents, English text. DRAFT: the service owner reviews and approves it with a lawyer.",
};

function tsBlock(b: LegalBlock, indent: string): string {
  if (typeof b === "string") return `${indent}${JSON.stringify(b)},`;
  return `${indent}{\n${indent}  list: [\n${b.list.map((x) => `${indent}    ${JSON.stringify(x)},`).join("\n")}\n${indent}  ],\n${indent}},`;
}

export function renderLegalTs(locale: Loc, set: Record<LegalDocId, LegalDoc>, source: string): string {
  const docs = LEGAL_DOCS.map((doc) => {
    const d = set[doc];
    const sections = d.sections
      .map((s) => `      {\n        id: ${JSON.stringify(s.id)},\n        title: ${JSON.stringify(s.title)},\n        body: [\n${s.body.map((b) => tsBlock(b, "          ")).join("\n")}\n        ],\n      },`)
      .join("\n");
    return `  ${doc}: {\n    title: ${JSON.stringify(d.title)},\n    summary: ${JSON.stringify(d.summary)},\n    sections: [\n${sections}\n    ],\n  },`;
  }).join("\n");
  return `/** ${HEADERS[locale]} */\n// Imported by scripts/legal-import.ts from ${source}; edit the Markdown there and import again.\nimport type { LegalSet } from "./types.ts";\n\nexport const ${NAMES[locale]}: LegalSet = {\n${docs}\n};\n`;
}

function main() {
  const opts = args();
  const src = path.resolve(ROOT, typeof opts.src === "string" ? opts.src : "../docs/legal");
  const outDir = path.resolve(ROOT, typeof opts.out === "string" ? opts.out : "src/content/legal");
  const date = typeof opts.date === "string" ? opts.date : new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new LegalImportError(`--date ${date}: YYYY-MM-DD`);
  if (!fs.existsSync(src)) {
    console.error(`No ${src}: nothing to import yet (stream 2 writes docs/legal).`);
    process.exit(1);
  }
  const imported = readLegalDir(src);
  const docs = Object.keys(imported) as LegalDocId[];
  if (!docs.length) throw new LegalImportError(`${src}: no <doc>.<locale>.md or <locale>/<doc>.md files (doc: ${LEGAL_DOCS.join(", ")})`);
  for (const doc of docs) console.log(`${doc}: ${imported[doc]!.ru.sections.map((s) => s.id).join(", ")}`);
  if (opts.check) {
    console.log("Check only: nothing written.");
    return;
  }
  fs.mkdirSync(outDir, { recursive: true });
  for (const l of LOCALES) {
    const set = Object.fromEntries(LEGAL_DOCS.map((doc) => [doc, imported[doc]?.[l] ?? LEGAL[l][doc]])) as Record<LegalDocId, LegalDoc>;
    fs.writeFileSync(path.join(outDir, `${l}.ts`), renderLegalTs(l, set, path.relative(ROOT, src).replace(/\\/g, "/") || "."));
  }
  const typesFile = path.join(outDir, "types.ts");
  if (fs.existsSync(typesFile)) {
    const t = fs.readFileSync(typesFile, "utf8").replace(/export const LEGAL_VERSION_DATE = "[^"]*";/, `export const LEGAL_VERSION_DATE = "${date}";`);
    fs.writeFileSync(typesFile, t);
  }
  console.log(`Wrote ${LOCALES.map((l) => `${l}.ts`).join(", ")} in ${outDir} (version ${date}). Run npm test.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, "scripts", "legal-import.ts")) {
  try {
    main();
  } catch (err) {
    if (err instanceof LegalImportError) {
      console.error(`Refused: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}
