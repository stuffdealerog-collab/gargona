// The source pack of the benchmark (briefs.md §1): what every run of a brief gets in work/in, checked
// before a series is planned. The owner collects it; the scripts only read it.
//
//   <pack>/sources.json           manifest: every source id with its basis (own, CC0, licence, consent…)
//   <pack>/<ID>/…                 the files of one source (A1, M1, L1…); merged flat into work/in
//   <pack>/notes/<C-brief>/reference.md   variant C, "notes" kind: metadata and the owner's timecoded notes
//
// A brief's sources are merged into one folder (work/in), so two of its sources must not carry the same
// relative path. Nothing in the pack may be a link, and no file name may name the benchmark (the model
// sees work/in). People in frame need a recorded consent (briefs.md §1: «согласие» in the source table).
import fs from "node:fs";
import path from "node:path";
import { sha256File } from "./files.mjs";
import { assertSafePath, lentries, linksInTree } from "./safety.mjs";

export const SOURCES_SCHEMA = "gargona.bench-sources/1";
export const BASES = ["own", "cc0", "license", "consent", "panel-contract"];
/** Words that would tell the model it is being benchmarked, in a file name it sees. */
export const REVEALING_NAME = /bench|gargona|claude|anthropic|rubric|blind|pilot|пилот|бенчмарк/i;
/** Files an OS leaves behind; they are copied like any file, so the check warns about them. */
const OS_LITTER = /^(desktop\.ini|thumbs\.db|\.ds_store)$/i;

/** The source table of briefs.md §1: [{ id, what, origin, consentRequired, tbd }]. */
export function parseSourceTable(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+1\./.test(l));
  if (start < 0) return out;
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const m = lines[i].match(/^\|\s*([A-Z]\d)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/);
    if (!m) continue;
    out.push({ id: m[1], what: m[2], origin: m[3], consentRequired: /согласи/i.test(m[3]), tbd: /TBD/.test(m[3]) });
  }
  return out;
}

/**
 * The source folders a run of `brief` gets, in order: its source ids, and for the variant C "notes" kind
 * the reference video is replaced by notes/<brief> (reference.md, briefs.md §4).
 */
export function briefSourceIds(brief, variant = null) {
  if (variant === "notes") return [...brief.sources.filter((s) => !/^R\d$/.test(s)), `notes/${brief.id}`];
  return [...brief.sources];
}

export function readManifest(packRoot) {
  const f = path.join(packRoot, "sources.json");
  if (!fs.existsSync(f)) return null;
  const j = JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
  if (j.schema !== SOURCES_SCHEMA || !j.sources || typeof j.sources !== "object") throw new Error(`${f}: not a ${SOURCES_SCHEMA} file`);
  return j;
}

/** Relative paths of every file in a folder (no link is followed: links are reported by linksInTree). */
function filesOf(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of lentries(d)) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.type === "dir") walk(path.join(d, e.name), r);
      else if (e.type === "file") out.push(r);
    }
  };
  walk(dir, "");
  return out;
}

/**
 * Check the pack for a set of briefs (with their variants). Returns { ok, problems, warnings, perBrief,
 * ids } — problems block a series; warnings are shown. `catalog`: parseSourceTable(briefs.md).
 */
export function checkSources({ packRoot, briefs, catalog = [], safety = {} }) {
  const problems = [];
  const warnings = [];
  const perBrief = {};
  if (!packRoot) return { ok: false, problems: ["no source pack (--sources DIR): the owner collects it before the pilot (briefs.md §1)"], warnings, perBrief, ids: [] };
  try {
    assertSafePath(packRoot, "source pack", safety);
  } catch (e) {
    return { ok: false, problems: [e.message], warnings, perBrief, ids: [] };
  }
  if (!fs.existsSync(packRoot) || !fs.statSync(packRoot).isDirectory()) return { ok: false, problems: [`source pack ${packRoot}: not a folder`], warnings, perBrief, ids: [] };
  let manifest = null;
  try {
    manifest = readManifest(packRoot);
  } catch (e) {
    problems.push(e.message);
  }
  if (!manifest && !problems.length) problems.push(`${path.join(packRoot, "sources.json")} is missing: list every source with its basis (${BASES.join(", ")}) — template: node bench/bench.mjs series sources-template`);
  const ids = [...new Set(briefs.flatMap(({ brief, variant }) => briefSourceIds(brief, variant)))].sort();
  const seen = new Map();
  for (const id of ids) {
    const dir = path.join(packRoot, ...id.split("/"));
    const notes = id.startsWith("notes/");
    if (!fs.existsSync(dir)) {
      problems.push(`${id}: folder ${dir} is missing`);
      continue;
    }
    const links = linksInTree(dir);
    if (links.length) {
      problems.push(`${id}: links in the pack (${links.join(", ")}); the model's folder gets real files only`);
      continue;
    }
    const files = filesOf(dir);
    if (!files.length) problems.push(`${id}: the folder is empty`);
    if (notes && !files.includes("reference.md")) problems.push(`${id}: reference.md is missing (briefs.md §4: metadata, the link and 8–15 timecoded notes)`);
    for (const f of files) {
      if (REVEALING_NAME.test(f)) problems.push(`${id}/${f}: the file name names the benchmark — the model sees it in work/in; rename it`);
      if (OS_LITTER.test(path.basename(f))) warnings.push(`${id}/${f}: an OS file; it would be copied into work/in`);
    }
    seen.set(id, files);
    if (notes) continue;
    const entry = manifest?.sources?.[id];
    const cat = catalog.find((c) => c.id === id);
    if (!cat) warnings.push(`${id}: not in the source table of briefs.md §1`);
    if (manifest && !entry) problems.push(`${id}: no entry in sources.json`);
    else if (entry) {
      if (!BASES.includes(entry.basis)) problems.push(`${id}: basis "${entry.basis ?? ""}" — one of ${BASES.join(", ")}`);
      if (cat?.consentRequired && entry.consent !== true) problems.push(`${id}: people in frame — record their consent in sources.json ("consent": true; briefs.md §1)`);
      if (entry.basis === "license" && !String(entry.note ?? "").trim()) warnings.push(`${id}: licensed — name the licence in "note"`);
    }
  }
  for (const { brief, variant } of briefs) {
    const list = briefSourceIds(brief, variant);
    const where = new Map();
    for (const id of list) {
      for (const f of seen.get(id) ?? []) {
        const key = f.toLowerCase();
        if (where.has(key)) problems.push(`${brief.id}${variant ? ` (${variant})` : ""}: ${where.get(key)}/${f} and ${id}/${f} would land on the same path in work/in; rename one`);
        else where.set(key, id);
      }
    }
    // a file of one source named like a folder of another (A1/clip and M1/clip/take.mp4) collides as well
    const folders = new Map();
    for (const [key, id] of where) {
      const parts = key.split("/");
      for (let i = 1; i < parts.length; i++) folders.set(parts.slice(0, i).join("/"), id);
    }
    for (const [key, id] of where) if (folders.has(key) && folders.get(key) !== id) problems.push(`${brief.id}${variant ? ` (${variant})` : ""}: ${id}/${key} is a file and ${folders.get(key)}/${key} a folder — they would land on the same path in work/in; rename one`);
    perBrief[variant ? `${brief.id}/${variant}` : brief.id] = list;
  }
  return { ok: problems.length === 0, problems, warnings, perBrief, ids, manifest };
}

/** SHA-256 of every file of the given sources: { id: { relPath: sha256 } } (streamed: sources can be long videos). */
export async function hashSources(packRoot, ids) {
  const out = {};
  for (const id of ids) {
    const dir = path.join(packRoot, ...id.split("/"));
    out[id] = {};
    for (const f of filesOf(dir)) out[id][f] = await sha256File(path.join(dir, ...f.split("/")));
  }
  return out;
}

/** The manifest template for the source ids of a set of briefs (the owner fills basis, consent, note). */
export function manifestTemplate(ids, catalog = []) {
  const sources = {};
  for (const id of ids.filter((x) => !x.startsWith("notes/"))) {
    const cat = catalog.find((c) => c.id === id);
    sources[id] = { what: cat?.what ?? "", basis: "", consent: cat?.consentRequired ? false : null, note: "" };
  }
  return { schema: SOURCES_SCHEMA, note: `basis: ${BASES.join(" | ")}. consent: true once the people in frame agreed (required where the source table says «согласие»). Nothing here is downloaded from YouTube or another platform (README §2.3).`, sources };
}

export { filesOf };
