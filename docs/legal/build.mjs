#!/usr/bin/env node
// Legal drafts (E9.3, R0.6) and support templates (E22.8): Markdown sources → docs/legal/legal.json, and the
// checks that keep them importable by the site (site/src/content/legal: LegalSet) and the app.
//
//   node docs/legal/build.mjs            rebuild legal.json and site/src/content/legal/public.ts (R0.3) from <locale>/*.md
//   node docs/legal/build.mjs --check    check the sources and that both are up to date (exit 1 on findings)
//   node docs/legal/build.mjs --check --vault "<Obsidian vault>"
//                                        also compare source/23-2.5.md and source/23-2.4-2.6.md with the live note 23
//   node docs/legal/build.mjs --self-test  prove that every check catches what it claims to
//   node docs/legal/build.mjs --placeholders [--locale ru]  every [placeholder] the owner fills, with where it is
//   node docs/legal/build.mjs --lock-ack   record the current acknowledgement versions in ack-lock.json (a version
//                                        already locked to another text is refused: change ACK_VERSION)
//
// Markdown format (one file per document and locale):
//   # Title                      (acknowledgement: "# Title {#id}")
//   > summary                    (one quoted paragraph right after the title)
//   ## Section title {#id}
//   > note                       (support templates only: when to use the template; never sent to a user)
//   Paragraph lines are joined with spaces; "- item" lines form one list (indented lines continue an item).
//   Acknowledgement only: "☐ text" is the checkbox, a line "[Text]" is the button.
//   <!-- comments --> are for the owner and the lawyer and never reach the JSON.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const LOCALES = ["ru", "uz", "en"];
export const DOCS = ["offer", "privacy", "refunds", "content", "ai"];
export const VERSION = "2026-10-18";
/** Version of the acknowledgement text: a new text needs a new ACK_VERSION and an entry in ack-lock.json (--lock-ack). */
export const ACK_VERSION = "2026-10-18";
const OUT = path.join(here, "legal.json");
const LOCK = path.join(here, "ack-lock.json");
/** The site's R0.3 module (stream 7 renders it on the download, Founders and «Где что работает» pages). */
export const SITE_PUBLIC = path.join(here, "..", "..", "site", "src", "content", "legal", "public.ts");
const PUBLIC_SOURCE = path.join(here, "source", "23-2.4-2.6.md");

// ---------------------------------------------------------------- parsing

export function parseMarkdown(text, kind = "doc") {
  const src = text.replace(/^﻿/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const doc = { title: null, id: null, summary: null, sections: [] };
  let section = null;
  let para = null;
  let list = null;
  let quote = null;
  let afterHeading = false;
  const target = () => (section ? section.body : (doc.preamble ??= []));
  const flush = () => {
    if (para) target().push(para.join(" "));
    if (list) target().push({ list: list.map((x) => x.join(" ")) });
    if (quote != null) {
      if (!section && doc.summary == null) doc.summary = quote.join(" ");
      else if (section && section.note == null) section.note = quote.join(" ");
      else throw new Error(`unexpected quoted paragraph: ${quote.join(" ").slice(0, 60)}`);
    }
    para = list = quote = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    let m;
    if ((m = line.match(/^#\s+(.+?)(?:\s+\{#([\w-]+)\})?$/))) {
      flush();
      if (doc.title) throw new Error("two titles");
      doc.title = m[1];
      doc.id = m[2] ?? null;
      afterHeading = true;
      continue;
    }
    if ((m = line.match(/^##\s+(.+?)\s+\{#([\w-]+)\}$/))) {
      flush();
      section = { id: m[2], title: m[1], body: [] };
      doc.sections.push(section);
      afterHeading = true;
      continue;
    }
    if (/^##\s/.test(line)) throw new Error(`section without an id: ${line}`);
    if (!line.trim()) {
      flush();
      continue;
    }
    if (/^>\s?/.test(line) && (afterHeading || quote != null)) {
      if (para || list) flush();
      (quote ??= []).push(line.replace(/^>\s?/, "").trim());
      continue;
    }
    afterHeading = false;
    if (kind === "ack" && (m = line.match(/^☐\s+(.+)$/))) {
      flush();
      doc.checkbox = m[1];
      continue;
    }
    if (kind === "ack" && (m = line.match(/^\[([^\]]+)\]$/))) {
      flush();
      doc.button = m[1];
      continue;
    }
    if ((m = line.match(/^-\s+(.+)$/))) {
      if (para || quote != null) flush();
      (list ??= []).push([m[1].trim()]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list[list.length - 1].push(line.trim());
      continue;
    }
    if (list || quote != null) flush();
    (para ??= []).push(line.trim());
  }
  flush();
  if (!doc.title) throw new Error("no title");
  return doc;
}

const hash = (s) => "sha256:" + crypto.createHash("sha256").update(s, "utf8").digest("hex");
const blockText = (b) => (typeof b === "string" ? b : b.list.join("\n"));

/** The text a person confirms, in a canonical form (its hash is logged with each confirmation). */
export function ackText(a) {
  return [a.title, ...a.body.map(blockText), a.checkbox, `[${a.button}]`].join("\n");
}

function loadLocale(locale) {
  const dir = path.join(here, locale);
  const read = (name, kind) => parseMarkdown(fs.readFileSync(path.join(dir, `${name}.md`), "utf8"), kind);
  const legal = {};
  for (const d of DOCS) {
    const doc = read(d);
    if (doc.preamble?.length) throw new Error(`${locale}/${d}.md: text before the first section`);
    for (const s of doc.sections) if (s.note != null) throw new Error(`${locale}/${d}.md#${s.id}: quoted notes belong to support templates only`);
    legal[d] = { title: doc.title, summary: doc.summary ?? "", sections: doc.sections.map(({ id, title, body }) => ({ id, title, body })) };
  }
  const a = read("acknowledgement", "ack");
  const ack = { id: a.id, version: `${a.id}/${locale}/${ACK_VERSION}`, locale, title: a.title, body: a.preamble ?? [], checkbox: a.checkbox, button: a.button };
  ack.sha256 = hash(ackText(ack));
  const s = read("support");
  const support = { title: s.title, summary: s.summary ?? "", templates: s.sections.map(({ id, title, note, body }) => ({ id, title, when: note ?? null, body })) };
  // R0.3: the public texts «Где что работает» (download page, Founders page, the page itself, the video line)
  const p = read("public");
  if (p.preamble?.length) throw new Error(`${locale}/public.md: text before the first section`);
  for (const x of p.sections) if (x.note != null) throw new Error(`${locale}/public.md#${x.id}: quoted notes belong to support templates only`);
  for (const x of p.sections) if (x.body.some((b) => typeof b !== "string")) throw new Error(`${locale}/public.md#${x.id}: paragraphs only (the site module ${path.basename(SITE_PUBLIC)} has no lists)`);
  const pub = { title: p.title, summary: p.summary ?? "", sections: p.sections.map(({ id, title, body }) => ({ id, title, body })) };
  return { legal, acknowledgement: ack, support, public: pub };
}

export function build() {
  const out = {
    schema: "gargona.legal/1",
    status: "draft",
    version: VERSION,
    note: "Generated by docs/legal/build.mjs from docs/legal/<locale>/*.md — edit the Markdown, not this file. DRAFTS: reviewed by a lawyer (E9.7), approved by the owner.",
    locales: LOCALES,
    docs: DOCS,
    legal: {},
    acknowledgement: {},
    support: {},
    public: {},
  };
  for (const l of LOCALES) {
    const r = loadLocale(l);
    out.legal[l] = r.legal;
    out.acknowledgement[l] = r.acknowledgement;
    out.support[l] = r.support;
    out.public[l] = r.public;
  }
  return out;
}

/** R0.3 sections of public.md: where each text goes (the site imports legal.json → public.<locale>). */
export const PUBLIC_SECTIONS = { download: "внизу страницы скачивания", founders: "страница Founders", page: "страница «Где что работает» (под текстом — offer#where)", "video-line": "описание русскоязычных роликов основателя (23 §2.6 п. 3)" };

// ---------------------------------------------------------------- checks

const canon = (s) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/\*\*/g, "").replace(/^\s*>\s?/gm, "").replace(/^\s*-\s+/gm, "").replace(/☐\s*/g, "").replace(/\s+/g, " ").trim();

/** (а) and (к) from source/23-2.5.md (or from the note itself): the quoted block of (а), the numbered points of (к). */
export function canonicalBlocks(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const start = (re) => lines.findIndex((l) => re.test(l));
  const ia = start(/^\*\*\(а\) Подтверждение в приложении\*\*/);
  const ib = start(/^\*\*\(б\)/);
  const ik = start(/^\*\*\(к\) Раздел оферты/);
  if (ia < 0 || ik < 0) throw new Error("§2.5 (а) or (к) not found");
  const endA = ib > ia ? ib : lines.findIndex((l, i) => i > ia && /^## /.test(l));
  const a = lines.slice(ia + 1, endA).filter((l) => /^>/.test(l)).join("\n");
  let endK = lines.findIndex((l, i) => i > ik && (/^#{2,3} /.test(l) || (/^\*\*\(/.test(l) && i > ik)));
  if (endK < 0) endK = lines.length;
  const k = lines.slice(ik + 1, endK).join("\n");
  return { a: canon(a), k: canon(k) };
}

const sectionText = (s) => canon(s.body.map(blockText).join("\n"));

/**
 * R0.3 from source/23-2.4-2.6.md (or from the note itself): the quoted block «Где что работает» of §2.4 (after
 * «**Сайт и скачивание.**») and the line of §2.6 p. 3 (inside the outer «…»).
 */
export function canonicalPublic(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const i = lines.findIndex((l) => /^\*\*Сайт и скачивание\.\*\*/.test(l));
  const j = lines.findIndex((l) => /\*\*Строка в описании русскоязычных роликов основателя\*\*/.test(l));
  if (i < 0 || j < 0) throw new Error("§2.4 «Сайт и скачивание» or §2.6 p. 3 not found");
  const quote = [];
  for (let k = i + 1; k < lines.length && /^>/.test(lines[k]); k++) quote.push(lines[k]);
  const m = lines[j].match(/для всех стран:\s*«(.*)»\.?\s*$/);
  if (!m) throw new Error("§2.6 p. 3: the quoted line not found");
  return { download: canon(quote.join("\n")), videoLine: canon(m[1]) };
}

/**
 * The fixed uz and en texts of the same two R0.3 texts («Переводы» of source/23-2.4-2.6.md; note 23 is Russian
 * only): { uz: { download, videoLine }, en: { … } } from the quoted lines under «### <locale> {#download|#video-line}».
 */
export function canonicalTranslations(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out = {};
  lines.forEach((l, i) => {
    const m = /^### (\w+) \{#(download|video-line)\}\s*$/.exec(l);
    if (!m) return;
    const quote = [];
    for (let k = i + 1; k < lines.length && !/^#{2,3} /.test(lines[k]); k++) if (/^>/.test(lines[k])) quote.push(lines[k]);
    (out[m[1]] ??= {})[m[2] === "download" ? "download" : "videoLine"] = canon(quote.join("\n"));
  });
  return out;
}

/** Sentences of a canonical text (a translation keeps the sentences of the Russian original). */
const sentenceCount = (s) => s.split(/(?<=[.!?…])\s+/).filter(Boolean).length;
const PROVIDERS = ["Anthropic", "OpenAI", "Google"];

/** The locale constants of the site module (separate constants: no object of ru/uz strings for the uz-beta scanner). */
const SITE_CONST = { ru: "whereRu", uz: "whereUz", en: "whereEn" };

/**
 * site/src/content/legal/public.ts — R0.3 for the site (stream 7): WHERE_IT_WORKS[locale].download / .founders /
 * .page / .videoLine. The closing «Подробнее — на странице «Где что работает».» line of a block becomes `more` (the
 * link to the page): it is the last paragraph wherever the Russian block ends with «Подробнее».
 */
export function publicTs(built) {
  const q = (s) => JSON.stringify(s);
  const block = (l, id, ind) => {
    const s = built.public[l].sections.find((x) => x.id === id);
    const ru = built.public.ru.sections.find((x) => x.id === id);
    if (!s || !ru) throw new Error(`${s ? "ru" : l}.public#${id} missing`);
    const hasMore = /^Подробнее\s/.test(blockText(ru.body.at(-1)));
    const paras = s.body.map(blockText);
    const body = hasMore ? paras.slice(0, -1) : paras;
    return [`{`, `${ind}  title: ${q(s.title)},`, `${ind}  paragraphs: [`, ...body.map((p) => `${ind}    ${q(p)},`), `${ind}  ],`, `${ind}  more: ${hasMore ? q(paras.at(-1)) : "null"},`, `${ind}}`].join("\n");
  };
  const loc = (l) => {
    const p = built.public[l];
    const video = p.sections.find((x) => x.id === "video-line");
    return [
      `const ${SITE_CONST[l]}: WhereItWorks = {`,
      `  title: ${q(p.title)},`,
      `  summary: ${q(p.summary)},`,
      `  download: ${block(l, "download", "  ")},`,
      `  founders: ${block(l, "founders", "  ")},`,
      `  page: ${block(l, "page", "  ")},`,
      `  videoLine: ${q(blockText(video.body[0]))},`,
      `};`,
    ].join("\n");
  };
  return `// Generated by docs/legal/build.mjs from docs/legal/<locale>/public.md (R0.3, note 23 §2.4 and §2.6) — edit the
// Markdown, then run \`node docs/legal/build.mjs\`; \`--check\` fails while this file is out of date.
/**
 * R0.3 «Где что работает» for the site: the block at the bottom of the download page (\`download\`, 23 §2.4 word
 * for word), the block on the Founders page (\`founders\`: the same text, then what Founders includes), the page
 * «Где что работает» itself (\`page\`; under it the site shows the offer's Appendix 2, LEGAL[locale].offer section
 * \`where\`) and the line for the descriptions of the founder's videos (\`videoLine\`, 23 §2.6 p. 3). DRAFTS like the
 * rest of docs/legal: the Founders paragraph and the page wait for the lawyer (E9.7); the Uzbek text for the
 * native speaker's proofreading. Ways around providers' restrictions are never mentioned (23 §2.6 p. 4).
 */
import type { Locale } from "../../i18n/locales.ts";

/** A block: its heading, its paragraphs and the closing line that links to the page «Где что работает» (or null). */
export interface WhereBlock {
  title: string;
  paragraphs: string[];
  more: string | null;
}

export interface WhereItWorks {
  title: string;
  summary: string;
  download: WhereBlock;
  founders: WhereBlock;
  page: WhereBlock;
  videoLine: string;
}

/** Date of these texts (docs/legal/build.mjs VERSION). */
export const WHERE_IT_WORKS_VERSION = ${q(VERSION)};

/** Sections of LEGAL[locale].offer the page uses: the table under its text and the terms its last paragraph names. */
export const WHERE_IT_WORKS_OFFER_SECTIONS = { table: "where", terms: "regions" } as const;

${LOCALES.map(loc).join("\n\n")}

export const WHERE_IT_WORKS: Record<Locale, WhereItWorks> = { ${LOCALES.map((l) => `${l}: ${SITE_CONST[l]}`).join(", ")} };
`;
}

export function check(built, { vault = null, publicSource = fs.readFileSync(PUBLIC_SOURCE, "utf8"), sitePublic = SITE_PUBLIC } = {}) {
  const findings = [];
  const f = (msg) => findings.push(msg);
  // count [placeholders] in the text leaves only (JSON brackets of arrays must not count)
  const leaves = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(leaves) : v && typeof v === "object" ? Object.values(v).flatMap(leaves) : []);
  const placeholders = (v) => leaves(v).reduce((n, t) => n + (t.match(/\[[^\]]+\]/g) ?? []).length, 0);
  const shape = (where, a, b) => {
    if (a.body.length !== b.body.length) return f(`${where}: ${b.body.length} blocks, ru has ${a.body.length}`);
    a.body.forEach((blk, j) => {
      const other = b.body[j];
      if (typeof blk !== typeof other) f(`${where}[${j}]: block type differs from ru`);
      else if (typeof blk !== "string" && blk.list.length !== other.list.length) f(`${where}[${j}]: list of ${other.list.length}, ru has ${blk.list.length}`);
    });
  };
  // 1. same documents, sections, block shapes and placeholders in every locale (site/test/marketing.test.ts)
  for (const d of DOCS) {
    const ru = built.legal.ru[d];
    if (ru.sections.length < 3) f(`ru.${d}: too few sections`);
    for (const l of LOCALES) {
      const doc = built.legal[l][d];
      if (!doc.title.trim() || !doc.summary.trim()) f(`${l}.${d}: title or summary missing`);
      const ids = doc.sections.map((s) => s.id).join();
      if (ids !== ru.sections.map((s) => s.id).join()) f(`${l}.${d}: sections ${ids} differ from ru`);
      doc.sections.forEach((s, i) => {
        const r = ru.sections[i];
        if (!r) return;
        shape(`${l}.${d}.${s.id}`, r, s);
        if (placeholders(s) !== placeholders(r)) f(`${l}.${d}.${s.id}: ${placeholders(s)} placeholders, ru has ${placeholders(r)}`);
        // the metric of site/test/marketing.test.ts (it counts on the JSON string), so the import passes it too
        const siteCount = (v) => (JSON.stringify(v).match(/\[[^\]]+\]/g) ?? []).length;
        if (siteCount(s) !== siteCount(r)) f(`${l}.${d}.${s.id}: placeholder count differs from ru by the site test's metric`);
      });
    }
  }
  const sup = built.support.ru.templates;
  for (const l of LOCALES) {
    const t = built.support[l].templates;
    if (t.map((x) => x.id).join() !== sup.map((x) => x.id).join()) f(`${l}.support: templates differ from ru`);
    t.forEach((x, i) => {
      if (!sup[i]) return;
      if (!x.when) f(`${l}.support.${x.id}: no "when" note`);
      shape(`${l}.support.${x.id}`, sup[i], x);
      if (placeholders(x.body) !== placeholders(sup[i].body)) f(`${l}.support.${x.id}: placeholders differ from ru`);
    });
    const a = built.acknowledgement[l];
    const ra = built.acknowledgement.ru;
    if (!a.checkbox || !a.button || !a.title) f(`${l}.acknowledgement: title, checkbox and button are required`);
    shape(`${l}.acknowledgement`, ra, a);
    if (a.id !== ra.id) f(`${l}.acknowledgement: id ${a.id} differs from ru ${ra.id}`);
    // R0.3 public texts: the same sections, blocks and placeholders in every locale
    const pu = built.public?.[l];
    const pr = built.public?.ru;
    if (!pu || !pr) f(`${l}.public: public.md missing`);
    else {
      if (!pu.title.trim() || !pu.summary.trim()) f(`${l}.public: title or summary missing`);
      const ids = pu.sections.map((s) => s.id).join();
      if (ids !== pr.sections.map((s) => s.id).join()) f(`${l}.public: sections ${ids} differ from ru`);
      pu.sections.forEach((s, i) => {
        if (!pr.sections[i]) return;
        shape(`${l}.public.${s.id}`, pr.sections[i], s);
        if (placeholders(s) !== placeholders(pr.sections[i])) f(`${l}.public.${s.id}: placeholders differ from ru`);
      });
      for (const id of Object.keys(PUBLIC_SECTIONS)) if (!pu.sections.some((s) => s.id === id)) f(`${l}.public: section #${id} (R0.3) missing`);
    }
  }
  // 2. the provider and data operator (site test)
  for (const l of LOCALES) {
    const sec = (d, id) => JSON.stringify(built.legal[l][d].sections.find((s) => s.id === id) ?? "");
    for (const [d, id] of [["offer", "terms"], ["offer", "contacts"], ["privacy", "operator"], ["privacy", "contacts"]]) if (!/ARTIFICIUM \[/.test(sec(d, id))) f(`${l}.${d}.${id}: ARTIFICIUM [legal details] missing`);
    const all = JSON.stringify(built.legal[l]) + JSON.stringify(built.support[l]) + JSON.stringify(built.acknowledgement[l]) + JSON.stringify(built.public?.[l] ?? "");
    if (/artificium/i.test(all.replaceAll("ARTIFICIUM", ""))) f(`${l}: ARTIFICIUM must be in capitals`);
    if (/(Канал|Kanal|Channel) ?[—:]/.test(JSON.stringify(built.legal[l].offer))) f(`${l}.offer: no «Channel» term`);
    // 3. what the texts must never contain
    if (/\b(yt-dlp|youtube-dl|savefrom|ssyoutube|y2mate|4k video downloader|gallery-dl)\b/i.test(all)) f(`${l}: names a download tool`);
    if (/\bJev\b/.test(all)) f(`${l}: names Jev (owner decision: no Jev)`);
    if (/рецепт|retsept|\brecipe/i.test(all)) f(`${l}: «рецепт» — workflows are called Спиры`);
    const withoutCirc = JSON.stringify(built.legal[l]) + JSON.stringify(built.acknowledgement[l]) + JSON.stringify(built.support[l].templates.filter((t) => t.id !== "circumvention")) + JSON.stringify(built.public?.[l] ?? "");
    if (/\bVPN\b/i.test(withoutCirc)) f(`${l}: VPN is named only in the refusal template (support#circumvention)`);
    if (l !== "ru" && /[А-Яа-яЁё]/.test(all.replace(/"(id|version|locale)":"[^"]*"/g, ""))) f(`${l}: Cyrillic letters left in the ${l} text`);
  }
  // 4. Uzbek orthography: ʻ (U+02BB) in oʻ gʻ, ʼ (U+02BC) for tutuq belgisi
  const uz = JSON.stringify(built.legal.uz) + JSON.stringify(built.support.uz) + JSON.stringify(built.acknowledgement.uz) + JSON.stringify(built.public?.uz ?? "");
  if (/[A-Za-z]['`‘’][A-Za-z]/.test(uz)) f("uz: ASCII or curly apostrophe inside a word (use ʻ U+02BB or ʼ U+02BC)");
  if (/[og]ʼ/i.test(uz)) f("uz: oʼ / gʼ — use ʻ (U+02BB)");
  if (!uz.includes("ʻ")) f("uz: no ʻ at all — encoding problem?");
  // 5. YouTube API disclosures (22 §4.12)
  for (const l of LOCALES) {
    const yt = JSON.stringify(built.legal[l].offer.sections.find((s) => s.id === "youtube") ?? "");
    for (const url of ["https://www.youtube.com/t/terms", "http://www.google.com/policies/privacy", "https://security.google.com/settings/security/permissions"]) if (!yt.includes(url)) f(`${l}.offer.youtube: ${url} missing`);
    const pv = JSON.stringify(built.legal[l].privacy.sections.find((s) => s.id === "youtube") ?? "");
    for (const url of ["http://www.google.com/policies/privacy", "https://security.google.com/settings/security/permissions"]) if (!pv.includes(url)) f(`${l}.privacy.youtube: ${url} missing`);
    if (!/30/.test(pv)) f(`${l}.privacy.youtube: the 30-day limit for unauthorised API data is missing`);
  }
  // 6. R0.6: the Russian texts are word for word note 23 §2.5 (а) and (к)
  const source = fs.readFileSync(path.join(here, "source", "23-2.5.md"), "utf8");
  const c = canonicalBlocks(source);
  const ackRu = canon(ackText(built.acknowledgement.ru));
  if (ackRu !== c.a) f(`ru.acknowledgement differs from 23 §2.5 (а):\n  have: ${ackRu}\n  want: ${c.a}`);
  const regions = built.legal.ru.offer.sections.find((s) => s.id === "regions");
  if (!regions || regions.title !== "Регионы и сторонние сервисы") f("ru.offer: section «Регионы и сторонние сервисы» (#regions) missing");
  else if (sectionText(regions) !== c.k) f(`ru.offer#regions differs from 23 §2.5 (к):\n  have: ${sectionText(regions)}\n  want: ${c.k}`);
  for (const l of LOCALES) if (!built.legal[l].offer.sections.some((s) => s.id === "sanctions") || !built.legal[l].offer.sections.some((s) => s.id === "where")) f(`${l}.offer: the appendices of (к) p. 8 and p. 9 are missing`);
  // R0.3: the download block (and the first paragraph of the Founders block) and the video line are word for word
  //       note 23 §2.4 and §2.6 p. 3
  const cp = canonicalPublic(publicSource);
  const pubOf = (l, id) => built.public?.[l]?.sections.find((s) => s.id === id);
  const firstOf = (l, id) => (pubOf(l, id)?.body?.[0] != null ? canon(blockText(pubOf(l, id).body[0])) : null);
  const first = (id) => firstOf("ru", id);
  if (first("download") !== cp.download) f(`ru.public#download differs from 23 §2.4:\n  have: ${first("download")}\n  want: ${cp.download}`);
  if (first("founders") !== cp.download) f(`ru.public#founders (first paragraph) differs from 23 §2.4:\n  have: ${first("founders")}\n  want: ${cp.download}`);
  if (first("video-line") !== cp.videoLine || pubOf("ru", "video-line")?.body.length !== 1) f(`ru.public#video-line differs from 23 §2.6 p. 3 (one paragraph):\n  have: ${first("video-line")}\n  want: ${cp.videoLine}`);
  //       … and in uz and en word for word the fixed translations of the excerpt («Переводы»), which keep the
  //       sentences of the Russian text and the provider names it gives as examples
  const tr = canonicalTranslations(publicSource);
  for (const l of LOCALES.filter((x) => x !== "ru")) {
    const want = tr[l];
    if (!want?.download || !want?.videoLine) {
      f(`source/23-2.4-2.6.md: the ${l} translation of 23 §2.4 or §2.6 p. 3 is missing («### ${l} {#download}», «### ${l} {#video-line}»)`);
      continue;
    }
    for (const [k, ru] of [["download", cp.download], ["videoLine", cp.videoLine]]) {
      if (sentenceCount(want[k]) !== sentenceCount(ru)) f(`source/23-2.4-2.6.md: the ${l} ${k} has ${sentenceCount(want[k])} sentences, the Russian text ${sentenceCount(ru)} — a translation does not drop or merge sentences`);
    }
    for (const name of PROVIDERS) if (!want.download.includes(name)) f(`source/23-2.4-2.6.md: the ${l} download text lost the provider ${name}`);
    if (firstOf(l, "download") !== want.download) f(`${l}.public#download differs from its fixed translation of 23 §2.4 (source/23-2.4-2.6.md «Переводы»):\n  have: ${firstOf(l, "download")}\n  want: ${want.download}`);
    if (firstOf(l, "founders") !== want.download) f(`${l}.public#founders (first paragraph) differs from its fixed translation of 23 §2.4:\n  have: ${firstOf(l, "founders")}\n  want: ${want.download}`);
    if (firstOf(l, "video-line") !== want.videoLine || pubOf(l, "video-line")?.body.length !== 1) f(`${l}.public#video-line differs from its fixed translation of 23 §2.6 p. 3 (one paragraph):\n  have: ${firstOf(l, "video-line")}\n  want: ${want.videoLine}`);
  }
  if (vault) {
    const note = path.join(vault, "Projects", "Gargona", "Стратегия 2026-10", "23 Пользователи из России.md");
    const text = fs.readFileSync(note, "utf8");
    const live = canonicalBlocks(text);
    if (live.a !== c.a) f("source/23-2.5.md (а) differs from the live note 23 — update the excerpt and the Russian acknowledgement");
    if (live.k !== c.k) f("source/23-2.5.md (к) differs from the live note 23 — update the excerpt and ru/offer.md#regions");
    const lp = canonicalPublic(text);
    if (lp.download !== cp.download || lp.videoLine !== cp.videoLine) f("source/23-2.4-2.6.md differs from the live note 23 §2.4 / §2.6 — update the excerpt and ru/public.md");
  }
  // 7. the confirmed text is tied to its version: the log stores version + sha256, so a changed text under an
  //    old version would make the log lie about what a person confirmed (ack-lock.json, never rewritten)
  const lock = readLock();
  for (const l of LOCALES) {
    const a = built.acknowledgement[l];
    const now = hash(ackText(a));
    if (a.sha256 !== now) f(`${l}.acknowledgement: sha256 does not match its text`);
    const locked = lock.versions[a.version];
    if (!locked) f(`${l}.acknowledgement ${a.version} is not in ack-lock.json: run node docs/legal/build.mjs --lock-ack`);
    else if (locked !== now) f(`${l}.acknowledgement text changed but its version ${a.version} did not: the log would show the old version for a new text — set a new ACK_VERSION in build.mjs, then run --lock-ack`);
  }
  // 8. the generated file is current
  const onDisk = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (onDisk !== JSON.stringify(built, null, 2) + "\n") f("legal.json is out of date: run node docs/legal/build.mjs");
  // 9. the site's R0.3 module is current, and the offer sections it names exist in every locale
  const siteOnDisk = fs.existsSync(sitePublic) ? fs.readFileSync(sitePublic, "utf8").replace(/\r\n/g, "\n") : "";
  let siteModule = null;
  try {
    siteModule = publicTs(built);
  } catch (e) {
    f(`site module public.ts cannot be generated: ${e.message}`);
  }
  if (siteModule != null && siteOnDisk !== siteModule) f(`${path.relative(path.join(here, "..", ".."), sitePublic).replace(/\\/g, "/")} is out of date: run node docs/legal/build.mjs`);
  for (const l of LOCALES) for (const id of ["where", "regions"]) if (!built.legal[l].offer.sections.some((s) => s.id === id)) f(`${l}.offer#${id} missing: the page «Где что работает» names it (WHERE_IT_WORKS_OFFER_SECTIONS)`);
  return findings;
}

/** ack-lock.json: { versions: { "<id>/<locale>/<date>": "sha256:…" } } — every text ever offered for confirmation. */
export function readLock(file = LOCK) {
  if (!fs.existsSync(file)) return { schema: "gargona.ack-lock/1", versions: {} };
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  if (j.schema !== "gargona.ack-lock/1" || typeof j.versions !== "object") throw new Error(`${file}: not a gargona.ack-lock/1 file`);
  return j;
}

/** Add the current acknowledgement versions to the lock; an existing version is never re-pointed to another text. */
export function lockAck(built, file = LOCK) {
  const lock = readLock(file);
  const added = [];
  for (const l of LOCALES) {
    const a = built.acknowledgement[l];
    const now = hash(ackText(a));
    const have = lock.versions[a.version];
    if (have && have !== now) throw new Error(`${a.version} is already locked to ${have.slice(0, 19)}… and the text is now ${now.slice(0, 19)}…: set a new ACK_VERSION in build.mjs`);
    if (!have) {
      lock.versions[a.version] = now;
      added.push(a.version);
    }
  }
  const out = {
    schema: "gargona.ack-lock/1",
    note: "Every acknowledgement text ever offered for confirmation: version → SHA-256 of the canonical text (build.mjs ackText). Entries are added by node docs/legal/build.mjs --lock-ack and never changed or removed; a new text needs a new ACK_VERSION.",
    versions: Object.fromEntries(Object.entries(lock.versions).sort(([x], [y]) => x.localeCompare(y))),
  };
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  return added;
}

/** The checks catch what they claim to: each mutation of a correct build must produce its finding. */
export function selfTest() {
  const base = build();
  const clone = () => JSON.parse(JSON.stringify(base));
  const sec = (b, l, d, id) => b.legal[l][d].sections.find((s) => s.id === id);
  const pubSec = (b, l, id) => b.public[l].sections.find((s) => s.id === id);
  const cases = [
    ["the Russian acknowledgement edited", (b) => (b.acknowledgement.ru.body[0] += " Изменено."), /differs from 23 §2\.5 \(а\)/],
    ["the Russian #regions edited", (b) => (sec(b, "ru", "offer", "regions").body[0] = "1. Другой текст."), /differs from 23 §2\.5 \(к\)/],
    ["an ASCII apostrophe in Uzbek", (b) => (b.legal.uz.offer.title = "Ommaviy o'ferta"), /apostrophe/],
    ["oʼ with U+02BC in Uzbek", (b) => (b.legal.uz.offer.summary += " toʼlov"), /oʼ \/ gʼ/],
    ["a section missing in English", (b) => b.legal.en.privacy.sections.pop(), /en\.privacy: sections/],
    ["a shorter list in Uzbek", (b) => sec(b, "uz", "offer", "terms").body[0].list.pop(), /list of/],
    ["a placeholder missing in English", (b) => (sec(b, "en", "offer", "subject").body[1] = "No placeholder here."), /placeholders/],
    ["VPN outside the refusal template", (b) => (sec(b, "ru", "offer", "subject").body[0] += " Используйте VPN."), /VPN/],
    ["a download tool named", (b) => (b.support.en.templates[0].body[0] += " Try yt-dlp."), /download tool/],
    ["Cyrillic left in English", (b) => (b.legal.en.ai.summary += " Привет"), /Cyrillic/],
    ["the data operator without ARTIFICIUM", (b) => (sec(b, "ru", "privacy", "operator").body[0] = "Оператор — мы."), /ARTIFICIUM/],
    ["the YouTube terms link removed", (b) => (sec(b, "uz", "offer", "youtube").body[0] = "x"), /youtube\.com\/t\/terms/],
    ["the 30-day API data limit removed", (b) => (sec(b, "en", "privacy", "youtube").body = ["http://www.google.com/policies/privacy https://security.google.com/settings/security/permissions"]), /30-day/],
    ["a support template without its note", (b) => (b.support.uz.templates[2].when = null), /no "when" note/],
    ["Jev named", (b) => (b.legal.en.ai.summary += " Jev"), /Jev/],
    ["an appendix removed", (b) => (b.legal.uz.offer.sections = b.legal.uz.offer.sections.filter((s) => s.id !== "where")), /appendices/],
    ["an acknowledgement text changed under the same version", (b) => (b.acknowledgement.en.title += " (edited)"), /text changed but its version/],
    ["an acknowledgement version that is not locked", (b) => (b.acknowledgement.uz.version = "regions-ack/uz/2099-01-01"), /not in ack-lock\.json/],
    ["the Russian download block edited (R0.3)", (b) => (b.public.ru.sections.find((s) => s.id === "download").body[0] += " Изменено."), /public#download differs from 23 §2\.4/],
    ["the Founders block without the verbatim paragraph", (b) => b.public.ru.sections.find((s) => s.id === "founders").body.shift(), /public#founders \(first paragraph\) differs/],
    ["the video line edited", (b) => (b.public.ru.sections.find((s) => s.id === "video-line").body[0] = "Оплата недоступна."), /public#video-line differs/],
    ["a public section missing in Uzbek", (b) => (b.public.uz.sections = b.public.uz.sections.filter((s) => s.id !== "founders")), /uz\.public: sections/],
    ["VPN on a public page", (b) => (b.public.en.sections[0].body[0] += " Use a VPN."), /VPN/],
    ["Cyrillic in the Uzbek public texts", (b) => (b.public.uz.summary += " Где"), /uz: Cyrillic/],
    ["the Uzbek download block edited (R0.3)", (b) => (pubSec(b, "uz", "download").body[0] += " Oʻzgartirildi."), /uz\.public#download differs from its fixed translation/],
    ["the English Founders block without the verbatim paragraph", (b) => pubSec(b, "en", "founders").body.shift(), /en\.public#founders \(first paragraph\) differs/],
    ["the English video line edited", (b) => (pubSec(b, "en", "video-line").body[0] = "Payment is not available."), /en\.public#video-line differs/],
    ["a translation that drops a sentence", () => {}, /en download has 3 sentences/, (t) => ({ publicSource: t.replace(" Payment from Russia and Belarus is not available yet.\n", "\n") })],
    ["a translation that loses a provider", () => {}, /uz download text lost the provider OpenAI/, (t) => ({ publicSource: t.replace("(masalan, Anthropic, OpenAI, Google)", "(masalan, Anthropic, Google)") })],
    ["the site module out of date", () => {}, /public\.ts is out of date/, () => ({ sitePublic: path.join(here, "no-such-public.ts") })],
  ];
  let failed = 0;
  const publicSource = fs.readFileSync(PUBLIC_SOURCE, "utf8");
  const baseline = check(base);
  console.log(`${baseline.length ? "✗" : "✓"} the current drafts pass every check${baseline.length ? `: ${baseline.join("; ")}` : ""}`);
  if (baseline.length) failed++;
  for (const [name, mutate, re, opts] of cases) {
    const b = clone();
    mutate(b);
    const hit = check(b, opts ? opts(publicSource) : {}).some((x) => re.test(x));
    console.log(`${hit ? "✓" : "✗"} caught: ${name}`);
    if (!hit) failed++;
  }
  return failed;
}

/**
 * Every [placeholder] the owner fills, by document and section (README «Что заполняет владелец»): one line per
 * place, so the reading on 08.11 can go through them in order.
 */
export function placeholderList(built, locale = "ru") {
  const out = [];
  const scan = (where, v) => {
    const texts = typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap((x) => (typeof x === "string" ? [x] : x.list ?? [])) : [];
    for (const t of texts) for (const m of t.matchAll(/\[[^\]]+\]/g)) out.push({ where, placeholder: m[0] });
  };
  for (const d of DOCS) for (const s of built.legal[locale][d].sections) {
    scan(`${d}#${s.id}`, s.title);
    scan(`${d}#${s.id}`, s.body);
  }
  for (const t of built.support[locale].templates) scan(`support#${t.id}`, t.body);
  for (const s of built.public?.[locale]?.sections ?? []) scan(`public#${s.id}`, s.body);
  return out;
}

// ---------------------------------------------------------------- CLI

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  try {
    if (argv.includes("--self-test")) {
      const failed = selfTest();
      console.log(failed ? `\n${failed} self-test check(s) FAILED` : "\nall self-test checks passed");
      process.exit(failed ? 1 : 0);
    }
    const built = build();
    if (argv.includes("--placeholders")) {
      const locale = argv.includes("--locale") ? argv[argv.indexOf("--locale") + 1] : "ru";
      if (!LOCALES.includes(locale)) throw new Error(`--locale ${locale ?? ""}: one of ${LOCALES.join(", ")}`);
      const list = placeholderList(built, locale);
      const by = new Map();
      for (const x of list) by.set(x.placeholder, [...(by.get(x.placeholder) ?? []), x.where]);
      for (const [p, where] of [...by].sort(([a], [b]) => a.localeCompare(b))) console.log(`${p}  —  ${[...new Set(where)].join(", ")}`);
      console.log(`\n${by.size} different placeholders in ${list.length} places (${locale}); the owner fills them (README «Что заполняет владелец»)`);
      process.exit(0);
    }
    if (argv.includes("--lock-ack")) {
      const added = lockAck(built);
      console.log(added.length ? `locked ${added.join(", ")} in ${path.relative(process.cwd(), LOCK)}` : "ack-lock.json already holds every current version");
      process.exit(0);
    }
    if (argv.includes("--check")) {
      const vault = argv.includes("--vault") ? argv[argv.indexOf("--vault") + 1] : null;
      const findings = check(built, { vault });
      for (const x of findings) console.log(`✗ ${x}`);
      const n = (o) => Object.values(o).reduce((s, d) => s + d.sections.length, 0);
      console.log(findings.length ? `\n${findings.length} finding(s)` : `✓ legal drafts: ${DOCS.length} documents × ${LOCALES.length} locales (${LOCALES.map((l) => `${l} ${n(built.legal[l])} sections`).join(", ")}), acknowledgement ${built.acknowledgement.ru.version} ${built.acknowledgement.ru.sha256.slice(0, 19)}…, ${built.support.ru.templates.length} support templates, R0.3 public texts (${built.public.ru.sections.map((s) => "#" + s.id).join(" ")}; ru/uz/en verbatim to the 23 excerpt, site public.ts current)${vault ? ", excerpt matches note 23" : ""}`);
      process.exit(findings.length ? 1 : 0);
    }
    fs.writeFileSync(OUT, JSON.stringify(built, null, 2) + "\n");
    fs.writeFileSync(SITE_PUBLIC, publicTs(built));
    console.log(`wrote ${path.relative(process.cwd(), OUT)} and ${path.relative(process.cwd(), SITE_PUBLIC)}`);
  } catch (e) {
    console.error(`legal build: ${e.message}`);
    process.exit(2);
  }
}
