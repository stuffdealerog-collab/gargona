#!/usr/bin/env node
// Uzbek strings of the beta for native proofreading (18, owner week 6: «вычитка узбекских строк беты»): every
// Uzbek string the beta shows — desktop app, activation, site and cabinet, Telegram bot, e-mails, installer,
// cloud brain messages, legal texts — in ONE file with its context (where it is, the key, the Russian source,
// the English version) and automatic pre-checks (apostrophes, ʻ/ʼ, Cyrillic, placeholders, untranslated).
//
//   node docs/legal/uz-beta/extract.mjs                 write strings.md (--csv: also strings.csv, the table
//                                                       for the proofreader); both are made on the day they are
//                                                       sent and not kept in git (.gitignore)
//   node docs/legal/uz-beta/extract.mjs --check         exit 1 when strings.md is out of date (not in npm test:
//                                                       other streams change strings every day)
//   node docs/legal/uz-beta/extract.mjs --mark-proofread <strings.csv>   after the native speaker's corrections
//                                                       are applied: record in baseline.json only the strings of
//                                                       the table that was SENT whose current text is the
//                                                       corrected one (uz_fixed) or, uncorrected, the sent one;
//                                                       everything else is listed, not marked
//
// Reads source files only; runs nothing. TypeScript is read with a small tolerant tokenizer (the repository's
// TypeScript 7 has no JavaScript compiler API): object literals of uz dictionaries, defineMessages(ns, ru, uz,
// en), objects with ru and uz keys, the installer's C# table and docs/legal/legal.json.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..", "..", "..");
const OUT_MD = path.join(here, "strings.md");
const OUT_CSV = path.join(here, "strings.csv");
const BASELINE = path.join(here, "baseline.json");
export const SCAN = ["src", "site/src", "site/server", "cloud/brain/src", "gateway/src", "installer/src"];
const SKIP_DIR = /(^|[\\/])(node_modules|dist|dist-next|release|test|tests|__tests__|playground|fixtures)([\\/]|$)/;
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|typetest\.ts$|\.d\.ts$/;

// ---------------------------------------------------------------- tokenizer (TypeScript / JavaScript)

const PUNCT3 = ["...", "===", "!==", "**=", "<<=", ">>=", "??=", "&&=", "||="];
const PUNCT2 = ["=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "**", "<<", ">>"];
const REGEX_AFTER = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^", "=>", "&&", "||", "??", "==", "===", "!=", "!==", "return", "typeof", "case", "in", "of", "new", "delete", "void", "throw", "else", "do"]);

function decodeEscape(src, i) {
  const c = src[i + 1];
  const simple = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };
  if (c in simple && !(c === "0" && /\d/.test(src[i + 2] ?? ""))) return [simple[c], 2];
  if (c === "x") return [String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16)), 4];
  if (c === "u" && src[i + 2] === "{") {
    const end = src.indexOf("}", i + 3);
    return [String.fromCodePoint(parseInt(src.slice(i + 3, end), 16)), end - i + 1];
  }
  if (c === "u") return [String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)), 6];
  if (c === "\r" && src[i + 2] === "\n") return ["", 3];
  if (c === "\n") return ["", 2];
  return [c ?? "", 2];
}

/**
 * Tokens: { t: "str" | "tpl" | "ident" | "num" | "punct" | "regex", v, line }, and comments apart
 * ({ t: "comment", v, line, before: token index }). Never throws: an unterminated '…' or "…" string ends at
 * the line break (JSX text with an apostrophe costs one line, not the file).
 */
export function tokenize(src) {
  const tokens = [];
  const comments = [];
  let i = 0;
  let line = 1;
  const last = () => tokens[tokens.length - 1];
  const push = (t, v, extra = {}) => tokens.push({ t, v, line, ...extra });
  const readTemplate = () => {
    // at the backtick; returns [text with ${…} as {…}, raw expressions]
    let out = "";
    let j = i + 1;
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\") {
        const [s, n] = decodeEscape(src, j);
        out += s;
        j += n;
        continue;
      }
      if (src[j] === "$" && src[j + 1] === "{") {
        let depth = 1;
        let k = j + 2;
        while (k < src.length && depth) {
          const ch = src[k];
          if (ch === "{") depth++;
          else if (ch === "}") depth--;
          else if (ch === "'" || ch === '"') {
            const q = ch;
            k++;
            while (k < src.length && src[k] !== q && src[k] !== "\n") k += src[k] === "\\" ? 2 : 1;
          } else if (ch === "`") {
            // nested template: skip to its end (one level of nesting is enough for message files)
            k++;
            while (k < src.length && src[k] !== "`") k += src[k] === "\\" ? 2 : 1;
          }
          if (depth) k++;
        }
        const expr = src.slice(j + 2, k).trim();
        out += `{${expr.replace(/\s+/g, " ")}}`;
        for (const ch of src.slice(j, k + 1)) if (ch === "\n") line++;
        j = k + 1;
        continue;
      }
      if (src[j] === "\n") line++;
      out += src[j];
      j++;
    }
    return [out, j + 1];
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      comments.push({ t: "comment", v: src.slice(i + 2, end < 0 ? src.length : end).trim(), line, before: tokens.length });
      i = end < 0 ? src.length : end;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const body = src.slice(i + 2, end < 0 ? src.length : end);
      comments.push({ t: "comment", v: body.replace(/^\s*\*\s?/gm, "").trim(), line, before: tokens.length });
      for (const ch of body) if (ch === "\n") line++;
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      let out = "";
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== "\n") {
        if (src[j] === "\\") {
          const [s, n] = decodeEscape(src, j);
          out += s;
          j += n;
        } else out += src[j++];
      }
      push("str", out);
      i = src[j] === c ? j + 1 : j;
      continue;
    }
    if (c === "`") {
      const startLine = line;
      const [text, end] = readTemplate();
      tokens.push({ t: "tpl", v: text, line: startLine });
      i = end;
      continue;
    }
    if (/[A-Za-z_$À-￿]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[\w$À-￿]/.test(src[j])) j++;
      push("ident", src.slice(i, j));
      i = j;
      continue;
    }
    if (/\d/.test(c) || (c === "." && /\d/.test(src[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < src.length && /[\w.]/.test(src[j])) j++;
      push("num", src.slice(i, j));
      i = j;
      continue;
    }
    if (c === "/") {
      const prev = last();
      const regexOk = !prev || (prev.t === "punct" && REGEX_AFTER.has(prev.v)) || (prev.t === "ident" && REGEX_AFTER.has(prev.v));
      if (regexOk) {
        let j = i + 1;
        let cls = false;
        while (j < src.length && src[j] !== "\n") {
          if (src[j] === "\\") j += 2;
          else if (src[j] === "[") cls = true, j++;
          else if (src[j] === "]") cls = false, j++;
          else if (src[j] === "/" && !cls) break;
          else j++;
        }
        j++;
        while (j < src.length && /[a-z]/i.test(src[j])) j++;
        push("regex", src.slice(i, j));
        i = j;
        continue;
      }
    }
    const p3 = src.slice(i, i + 3);
    const p2 = src.slice(i, i + 2);
    if (PUNCT3.includes(p3)) {
      push("punct", p3);
      i += 3;
    } else if (PUNCT2.includes(p2)) {
      push("punct", p2);
      i += 2;
    } else {
      push("punct", c);
      i++;
    }
  }
  return { tokens, comments };
}

// ---------------------------------------------------------------- object literals

const OPEN = { "(": ")", "[": "]", "{": "}" };
const isP = (t, v) => t && t.t === "punct" && t.v === v;
const textOf = (t) => (t.t === "str" || t.t === "tpl" ? t.v : null);

/** Index after the bracket group that opens at i. */
function skipGroup(tokens, i) {
  const open = tokens[i].v;
  const close = OPEN[open];
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    if (isP(tokens[j], open)) depth++;
    else if (isP(tokens[j], close)) {
      depth--;
      if (!depth) return j + 1;
    }
  }
  return tokens.length;
}

/** End of an expression starting at i (at a top-level , ; ) ] or }). */
function exprEnd(tokens, i) {
  let j = i;
  while (j < tokens.length) {
    const t = tokens[j];
    if (t.t === "punct" && (t.v === "(" || t.v === "[" || t.v === "{")) {
      j = skipGroup(tokens, j);
      continue;
    }
    if (t.t === "punct" && [",", ";", ")", "]", "}"].includes(t.v)) return j;
    j++;
  }
  return j;
}

/**
 * Parse the object literal opening at tokens[i] ("{"). Returns { node: { props: [{ key, value, line, index }] },
 * end } or null when it is not an object literal (a block, a destructuring pattern that does not parse…).
 * value: { kind: "obj", node } | { kind: "text", text, line } | { kind: "other" }.
 */
export function parseObjectAt(tokens, i) {
  if (!isP(tokens[i], "{")) return null;
  const props = [];
  let j = i + 1;
  for (;;) {
    const t = tokens[j];
    if (!t) return null;
    if (isP(t, "}")) return { node: { props }, end: j + 1 };
    if (isP(t, "...")) {
      j = exprEnd(tokens, j + 1);
    } else {
      let key = null;
      const keyIndex = j;
      if (t.t === "ident" || t.t === "num") key = t.v;
      else if (t.t === "str") key = t.v;
      else if (t.t === "tpl" && !/\{/.test(t.v)) key = t.v;
      else if (isP(t, "[")) {
        const end = skipGroup(tokens, j);
        const inner = tokens.slice(j + 1, end - 1);
        key = inner.length === 1 && inner[0].t === "str" ? inner[0].v : `[${inner.map((x) => x.v).join("")}]`;
        j = end - 1;
      } else return null;
      j++;
      // getters and setters, async methods
      if ((key === "get" || key === "set" || key === "async") && tokens[j] && (tokens[j].t === "ident" || tokens[j].t === "str") && isP(tokens[j + 1], "(")) {
        key = tokens[j].v;
        j++;
      }
      const n = tokens[j];
      if (isP(n, ":")) {
        const v0 = j + 1;
        let value = { kind: "other" };
        if (isP(tokens[v0], "{")) {
          const sub = parseObjectAt(tokens, v0);
          if (sub && (isP(tokens[sub.end], ",") || isP(tokens[sub.end], "}"))) {
            value = { kind: "obj", node: sub.node };
            j = sub.end;
          } else j = exprEnd(tokens, v0);
        } else {
          const end = exprEnd(tokens, v0);
          const texts = [];
          let braces = 0;
          for (let k = v0; k < end; k++) {
            if (isP(tokens[k], "{")) braces++;
            else if (isP(tokens[k], "}")) braces--;
            const tx = textOf(tokens[k]);
            // inside a nested object a string before ":" is a key; at the top it is a branch of ?:
            if (tx != null && !(braces > 0 && isP(tokens[k + 1], ":"))) texts.push(tx);
          }
          if (texts.length) value = { kind: "text", text: texts.join(" … "), line: tokens[v0].line, parts: texts.length };
          j = end;
        }
        props.push({ key, value, line: tokens[keyIndex].line, index: keyIndex });
      } else if (isP(n, "(")) {
        // method: skip parameters, an optional return type, the body
        j = skipGroup(tokens, j);
        while (tokens[j] && !isP(tokens[j], "{")) j++;
        j = tokens[j] ? skipGroup(tokens, j) : j;
      } else if (isP(n, ",") || isP(n, "}")) {
        // shorthand property
      } else if (isP(n, "=")) {
        // a destructuring default: not an object literal
        return null;
      } else return null;
    }
    if (isP(tokens[j], ",")) j++;
    else if (!isP(tokens[j], "}")) return null;
  }
}

/** Flatten an object node: { "a.b": { text, line, index } } (plural forms become key.one, key.other…). */
export function flatten(node, prefix = "", out = {}) {
  for (const p of node.props) {
    const k = prefix ? `${prefix}.${p.key}` : p.key;
    if (p.value.kind === "obj") flatten(p.value.node, k, out);
    else if (p.value.kind === "text") out[k] = { text: p.value.text, line: p.value.line, index: p.index, parts: p.value.parts };
  }
  return out;
}

/** The section comment in force at a token index (the last comment before it, inside the same object). */
function sectionAt(comments, index, start) {
  let best = null;
  for (const c of comments) {
    if (c.before > index) break;
    if (c.before < start || c.v.length >= 140 || /^eslint|^@ts-/.test(c.v)) continue;
    const v = c.v.replace(/^[─━═—\-–=\s]+|[─━═—\-–=\s]+$/g, "");
    // a language banner («UZ (Latin)») says nothing about the screen
    if (v && !/^(uz|ru|en|oʻzbekcha|русский|english)\b/i.test(v)) best = v;
  }
  return best;
}

// ---------------------------------------------------------------- extraction from one file

const DICT_NAME = /^(ru|uz|en)([A-Z]\w*)?$/;

/**
 * Raw finds of one TS/JS file: { dicts: [{ lang, base, flat, start }], messages: [{ ns, ru, uz, en, start }],
 * inline: [{ path, ru, uz, en }] }.
 */
export function scanSource(text) {
  const { tokens, comments } = tokenize(text);
  const consumed = [];
  const inConsumed = (i) => consumed.some(([a, b]) => i >= a && i < b);
  const dicts = [];
  const messages = [];
  const inline = [];
  /** Every `const NAME = { … }` of the file, flattened: defineMessages may name its dictionaries. */
  const declared = new Map();
  const pending = [];
  const flatWithSections = (node, start) => {
    const f = flatten(node);
    for (const v of Object.values(f)) v.section = sectionAt(comments, v.index, start);
    return f;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t === "ident" && t.v === "defineMessages" && isP(tokens[i + 1], "(")) {
      const close = skipGroup(tokens, i + 1);
      const args = [];
      let j = i + 2;
      while (j < close - 1) {
        const end = exprEnd(tokens, j);
        args.push([j, end]);
        j = end + 1;
      }
      // an argument is an object literal, or the name of a dictionary declared in the file
      const arg = (k) => {
        if (!args[k]) return null;
        const [a, b] = args[k];
        if (isP(tokens[a], "{")) {
          const o = parseObjectAt(tokens, a);
          return o ? { flat: flatWithSections(o.node, a) } : null;
        }
        if (b - a === 1 && tokens[a].t === "ident") return { name: tokens[a].v };
        return null;
      };
      const ns = args[0] && tokens[args[0][0]].t === "str" ? tokens[args[0][0]].v : null;
      pending.push({ ns, ru: arg(1), uz: arg(2), en: arg(3), line: t.line });
      consumed.push([i, close]);
      i = close - 1;
      continue;
    }
    if (t.t === "ident" && (t.v === "const" || t.v === "let" || t.v === "var") && tokens[i + 1]?.t === "ident") {
      const name = tokens[i + 1].v;
      let j = i + 2;
      // skip a type annotation up to "=" (generics and object types are skipped as groups)
      if (isP(tokens[j], ":")) {
        j++;
        while (j < tokens.length && !isP(tokens[j], "=") && !isP(tokens[j], ";")) {
          if (isP(tokens[j], "(") || isP(tokens[j], "[") || isP(tokens[j], "{")) j = skipGroup(tokens, j);
          else if (isP(tokens[j], "<")) {
            let d = 0;
            for (; j < tokens.length; j++) {
              if (isP(tokens[j], "<")) d++;
              else if (isP(tokens[j], ">")) d--;
              else if (isP(tokens[j], ">>")) d -= 2;
              if (d <= 0) break;
            }
            j++;
          } else j++;
        }
      }
      if (isP(tokens[j], "=") && isP(tokens[j + 1], "{")) {
        const o = parseObjectAt(tokens, j + 1);
        if (o) {
          const m = name.match(DICT_NAME);
          const flat = flatWithSections(o.node, j + 1);
          declared.set(name, flat);
          if (m) dicts.push({ lang: m[1], base: m[2] ?? "", name, flat, line: t.line });
          else collectInline(o.node, name, inline, comments, j + 1);
          consumed.push([j + 1, o.end]);
          i = o.end - 1;
        }
      }
      continue;
    }
    if (isP(t, "{") && !inConsumed(i)) {
      const o = parseObjectAt(tokens, i);
      if (o && o.node.props.length) {
        const before = inline.length;
        collectInline(o.node, contextName(tokens, i), inline, comments, i);
        if (inline.length > before || hasRuUz(o.node)) {
          consumed.push([i, o.end]);
          i = o.end - 1;
        }
      }
    }
  }
  const resolve = (a) => (a ? a.flat ?? declared.get(a.name) ?? null : null);
  const named = new Set();
  for (const p of pending) {
    const uz = resolve(p.uz);
    if (!uz) continue;
    messages.push({ ns: p.ns, ru: resolve(p.ru) ?? {}, uz, en: resolve(p.en) ?? {}, line: p.line });
    for (const a of [p.ru, p.uz, p.en]) if (a?.name) named.add(a.name);
  }
  // a dictionary that defineMessages uses is not a dictionary of its own (no double counting)
  return { dicts: dicts.filter((d) => !named.has(d.name)), messages, inline };
}

const hasRuUz = (node) => node.props.some((p) => p.key === "uz") && node.props.some((p) => p.key === "ru");

/** A name for an object that is not a declaration: the property or call it belongs to. */
function contextName(tokens, i) {
  for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
    if (tokens[k].t === "ident" && tokens[k].v !== "return") return tokens[k].v;
    if (tokens[k].t === "str") return tokens[k].v;
  }
  return "";
}

/** Objects with ru and uz keys anywhere in a tree: leaves pair directly; objects pair by their sub-keys. */
function collectInline(node, prefix, out, comments, start) {
  if (hasRuUz(node)) {
    const get = (lang) => node.props.find((p) => p.key === lang)?.value;
    const [ru, uz, en] = ["ru", "uz", "en"].map(get);
    if (uz?.kind === "text") {
      const uzProp = node.props.find((p) => p.key === "uz");
      out.push({ path: prefix, ru: ru?.kind === "text" ? ru.text : null, uz: uz.text, en: en?.kind === "text" ? en.text : null, line: uz.line, section: sectionAt(comments, uzProp.index, start), parts: uz.parts });
    } else if (uz?.kind === "obj") {
      const fu = flatten(uz.node);
      const fr = ru?.kind === "obj" ? flatten(ru.node) : {};
      const fe = en?.kind === "obj" ? flatten(en.node) : {};
      for (const [k, v] of Object.entries(fu)) out.push({ path: prefix ? `${prefix}.${k}` : k, ru: fr[k]?.text ?? null, uz: v.text, en: fe[k]?.text ?? null, line: v.line, section: null, parts: v.parts });
    }
  }
  for (const p of node.props) if (p.value.kind === "obj" && p.key !== "uz" && p.key !== "ru" && p.key !== "en") collectInline(p.value.node, prefix ? `${prefix}.${p.key}` : p.key, out, comments, start);
}

/** The installer's table: ["key"] = new[] { "ru", "uz", "en" } (C# regular and verbatim strings). */
export function scanCsharp(text) {
  const out = [];
  const strRe = /@"((?:[^"]|"")*)"|"((?:[^"\\]|\\.)*)"/g;
  const dec = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (m, e) => (e[0] === "u" && e.length === 5 ? String.fromCharCode(parseInt(e.slice(1), 16)) : { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\", "0": "\0" }[e] ?? e));
  for (const m of text.matchAll(/\[\s*"([^"]+)"\s*\]\s*=\s*new\s*\[\]\s*\{([\s\S]*?)\}\s*,/g)) {
    const strs = [...m[2].matchAll(strRe)].map((x) => (x[1] != null ? x[1].replace(/""/g, '"') : dec(x[2])));
    if (strs.length !== 3) continue;
    const line = text.slice(0, m.index).split("\n").length;
    out.push({ path: m[1], ru: strs[0], uz: strs[1], en: strs[2], line });
  }
  return out;
}

/** docs/legal/legal.json: every user-facing block of every document, paired by position across locales. */
export function legalEntries(built) {
  const out = [];
  const blocks = (doc, base) => {
    const list = [];
    if (doc.title != null) list.push([`${base}.title`, doc.title]);
    if (doc.summary) list.push([`${base}.summary`, doc.summary]);
    for (const [si, s] of (doc.sections ?? doc.templates ?? []).entries()) {
      const sid = s.id ?? si;
      if (s.title) list.push([`${base}#${sid}.title`, s.title]);
      for (const [bi, b] of (s.body ?? []).entries()) {
        if (typeof b === "string") list.push([`${base}#${sid}.${bi + 1}`, b]);
        else for (const [li, x] of b.list.entries()) list.push([`${base}#${sid}.${bi + 1}.${li + 1}`, x]);
      }
    }
    for (const [bi, b] of (Array.isArray(doc.body) && !doc.sections ? doc.body : []).entries()) list.push([`${base}.${bi + 1}`, typeof b === "string" ? b : b.list.join("\n")]);
    if (doc.checkbox) list.push([`${base}.checkbox`, doc.checkbox]);
    if (doc.button) list.push([`${base}.button`, doc.button]);
    return list;
  };
  const set = (l) => [
    ...Object.entries(built.legal?.[l] ?? {}).flatMap(([d, doc]) => blocks(doc, d)),
    ...(built.acknowledgement?.[l] ? blocks(built.acknowledgement[l], "acknowledgement") : []),
    ...(built.support?.[l] ? blocks(built.support[l], "support") : []),
    ...(built.public?.[l] ? blocks(built.public[l], "public") : []),
  ];
  const ru = new Map(set("ru"));
  const en = new Map(set("en"));
  for (const [k, uz] of set("uz")) out.push({ path: k, ru: ru.get(k) ?? null, uz, en: en.get(k) ?? null });
  return out;
}

// ---------------------------------------------------------------- the whole repository

export function surfaceOf(rel) {
  const r = rel.replaceAll("\\", "/");
  if (r.startsWith("src/renderer-next/activation/")) return "Приложение: активация и подписка";
  if (r.startsWith("src/renderer-next/")) return "Приложение: интерфейс «Взгляд»";
  if (r.startsWith("src/renderer/")) return "Приложение: студия (панели)";
  if (r.startsWith("src/")) return "Приложение: системные сообщения";
  if (r.startsWith("site/server/telegram/")) return "Telegram-бот";
  if (r.startsWith("site/server/auth/")) return "Письма";
  if (r.startsWith("site/server/")) return "Сайт: сервер";
  if (r.startsWith("site/src/i18n/hub/")) return "Сайт: Hub";
  if (r.startsWith("site/src/i18n/marketing/")) return "Сайт: страницы";
  if (r.startsWith("site/src/")) return "Сайт и кабинет";
  if (r.startsWith("cloud/")) return "Облачный мозг";
  if (r.startsWith("gateway/")) return "Шлюз";
  if (r.startsWith("installer/")) return "Установщик";
  if (r.startsWith("docs/legal/")) return "Юридические тексты";
  return "Другое";
}
export const SURFACE_ORDER = ["Приложение: интерфейс «Взгляд»", "Приложение: студия (панели)", "Приложение: активация и подписка", "Приложение: системные сообщения", "Установщик", "Сайт: страницы", "Сайт и кабинет", "Сайт: Hub", "Сайт: сервер", "Письма", "Telegram-бот", "Облачный мозг", "Шлюз", "Юридические тексты", "Другое"];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (!SKIP_DIR.test(e.name) && !SKIP_DIR.test(path.sep + e.name + path.sep)) walk(p, out);
    } else if (/\.(ts|tsx|mts|js|mjs|cs)$/.test(e.name) && !SKIP_FILE.test(e.name)) out.push(p);
  }
  return out;
}

const BRANDS = /^(Gargona|Claude|ARTIFICIUM|Telegram|YouTube|Founders|Studio|Hub|Pro|GAZE|EARS|EYES|MOTION|EDIT|OK|Ok)$/;

/** Automatic pre-checks of one Uzbek string (hints for the proofreader, not verdicts). */
export function checksOf(e) {
  const out = [];
  const uz = e.uz ?? "";
  // code-like strings (URLs, CSS, file names) are not prose
  const prose = uz.replace(/https?:\/\/\S+/g, "").replace(/`[^`]*`/g, "").replace(/<[^>]+>/g, "");
  if (/[A-Za-zʻʼ]['`‘’][A-Za-z]/.test(prose)) out.push("апостроф ' или ‘ ’ внутри слова — нужен ʻ (oʻ, gʻ) или ʼ (tutuq belgisi)");
  // oʼ / gʼ: wrong in an Uzbek word («oʼzbek»), right after a foreign name with a suffix («FFmpegʼni», «Studioʼimdan»)
  for (const m of prose.matchAll(/([A-Za-zʻ]*)([oOgG])ʼ/g)) {
    const word = m[1] + m[2];
    if (word.length >= 2 && /[A-Z]/.test(word)) continue;
    out.push("oʼ / gʼ со знаком ʼ — в oʻ, gʻ нужен ʻ (U+02BB)");
    break;
  }
  if (/(?<![oOgG])ʻ/.test(prose)) out.push("ʻ не после o/g — tutuq belgisi пишется ʼ (U+02BC)?");
  if (/[А-Яа-яЁёЎўҚқҒғҲҳ]/.test(prose) && uz !== e.ru) out.push("кириллица в латинском тексте");
  const ph = (s) => [...new Set((s ?? "").match(/\{[A-Za-z_$][\w.$ ()?:'"]*\}/g) ?? [])].sort().join(" ");
  // a plural form is compared with every Russian form of the key: Uzbek has one/other, Russian one/few/many/other,
  // and Russian "other" (fractions) may leave {n} out
  const ruPh = e.ruForms?.length ? ph(e.ruForms.join(" ")) : ph(e.ru);
  if (e.ru != null && ruPh !== ph(uz)) out.push(`подстановки отличаются от русского: ${ph(uz) || "нет"} против ${ruPh || "нет"}`);
  const properNames = uz.trim().split(/\s+/).every((w) => /^[A-Z0-9]/.test(w));
  if (e.en != null && uz === e.en && /[a-z]{3,}\s+[a-z]{3,}/i.test(uz) && !BRANDS.test(uz.trim()) && !properNames) out.push("совпадает с английским — не переведено?");
  const edges = (s) => `${/^\s/.test(s ?? "") ? "L" : ""}${/\s$/.test(s ?? "") ? "R" : ""}`;
  if (/^\s|\s$/.test(uz) && !/^\s*$/.test(uz) && (e.ru == null || edges(uz) !== edges(e.ru))) out.push("пробел в начале или в конце (у русского иначе)");
  if (/ {2,}/.test(uz)) out.push("двойной пробел");
  if (e.ru == null) out.push("русский источник не найден автоматически");
  return out;
}

/**
 * Reading priority (the owner has 2–3 hours in week 6): 1 — what every tester sees on the way in (installer,
 * setup, onboarding, home, activation, the bot, e-mails, licence and cloud messages, the core dictionary);
 * 2 — the studio panels, the site and the cabinet, support templates; 3 — the owner's admin console and the long
 * legal documents (they go to the lawyer and a translator anyway, E9.7).
 */
export const PRIORITIES = { 1: "Приоритет 1 — первый запуск, активация, бот, письма", 2: "Приоритет 2 — студия, сайт и кабинет, заготовки поддержки", 3: "Приоритет 3 — админка владельца и юридические документы" };
export function priorityOf(e) {
  const f = e.file;
  if (f === "docs/legal/legal.json") return /^support/.test(e.key) ? 2 : /^(acknowledgement|public)/.test(e.key) ? 1 : 3;
  if (/^site\/src\/i18n\/console\/|^site\/server\/routes\/admin/.test(f)) return 3;
  if (/^installer\/|^src\/renderer-next\/(setup|onboarding|home|coach|presence|activation|brand|i18n)\/|^src\/main\/|^site\/server\/(telegram|auth)\/|^cloud\//.test(f)) return 1;
  return 2;
}
const words = (s) => (s.match(/[\p{L}\p{N}ʻʼ]+/gu) ?? []).length;
/**
 * Proofreading against the Russian source, not plain reading: a bilingual pass runs at about 25–40 words a
 * minute, so the estimate takes 30 (the owner plans week 6 by it).
 */
export const WORDS_PER_MINUTE = 30;
const hoursText = (m) => (m >= 60 ? ` (≈ ${(Math.round((m / 60) * 10) / 10).toString().replace(".", ",")} ч)` : "");

/** Codes, not words: locale tags (uz-Latn-UZ), file paths (./uz.ts), short codes (UZ, uz). Nothing to proofread. */
export function isTechnical(s) {
  const t = s.trim();
  return !/\s/.test(t) && /^[A-Za-z0-9_.\/:-]+$/.test(t) && (/[._\/:-]/.test(t) || t.length <= 3);
}

/** Every Uzbek string of the repository with context: [{ id, surface, file, line, key, section, ru, en, uz, checks }]. */
export function extractAll({ root = ROOT, legalJson = path.join(root, "docs", "legal", "legal.json") } = {}) {
  const files = SCAN.flatMap((d) => walk(path.join(root, d)));
  const entries = [];
  const errors = [];
  const dictRoots = new Map();
  /** Every Russian string of defineMessages (its plural forms complete the Uzbek ones' placeholder check). */
  const ruPlurals = [];
  const rel = (f) => path.relative(root, f).replaceAll("\\", "/");
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    // defineMessages(ns, ru, uz, en) is positional: such files need not contain the word "uz" at all
    if (!/\buz\b|\buz[A-Z]|["']uz["']|defineMessages\s*\(/.test(text)) continue;
    const r = rel(f);
    if (f.endsWith(".cs")) {
      for (const e of scanCsharp(text)) entries.push({ file: r, line: e.line, key: e.path, section: null, ru: e.ru, en: e.en, uz: e.uz });
      continue;
    }
    let found;
    try {
      found = scanSource(text);
    } catch (err) {
      errors.push(`${r}: ${err.message}`);
      continue;
    }
    for (const d of found.dicts) {
      const k = `${path.dirname(r)}|${d.base}`;
      if (!dictRoots.has(k)) dictRoots.set(k, {});
      dictRoots.get(k)[d.lang] = { file: r, ...d };
    }
    for (const m of found.messages) {
      for (const [key, v] of Object.entries(m.uz)) entries.push({ file: r, line: v.line, key: m.ns ? `${m.ns}:${key}` : key, section: m.ru[key]?.section ?? v.section ?? null, ru: m.ru[key]?.text ?? null, en: m.en[key]?.text ?? null, uz: v.text });
      for (const [key, v] of Object.entries(m.ru)) ruPlurals.push({ file: r, key: m.ns ? `${m.ns}:${key}` : key, text: v.text });
    }
    for (const x of found.inline) entries.push({ file: r, line: x.line, key: x.path, section: x.section, ru: x.ru, en: x.en, uz: x.uz });
  }
  for (const [, langs] of dictRoots) {
    if (!langs.uz) continue;
    for (const [key, v] of Object.entries(langs.uz.flat)) entries.push({ file: langs.uz.file, line: v.line, key, section: langs.ru?.flat[key]?.section ?? v.section ?? null, ru: langs.ru?.flat[key]?.text ?? null, en: langs.en?.flat[key]?.text ?? null, uz: v.text });
  }
  if (fs.existsSync(legalJson)) {
    const built = JSON.parse(fs.readFileSync(legalJson, "utf8"));
    for (const e of legalEntries(built)) entries.push({ file: "docs/legal/legal.json", line: null, key: e.path, section: null, ru: e.ru, en: e.en, uz: e.uz });
  }
  const PLURAL = /\.(zero|one|two|few|many|other)$/;
  const forms = new Map();
  for (const e of entries) {
    if (!PLURAL.test(e.key) || e.ru == null) continue;
    const k = `${e.file}|${e.key.replace(PLURAL, "")}`;
    forms.set(k, [...(forms.get(k) ?? []), e.ru]);
  }
  // the Russian forms come from the ru dictionary even where Uzbek has fewer forms
  for (const p of ruPlurals) {
    if (!PLURAL.test(p.key)) continue;
    const k = `${p.file}|${p.key.replace(PLURAL, "")}`;
    if (!(forms.get(k) ?? []).includes(p.text)) forms.set(k, [...(forms.get(k) ?? []), p.text]);
  }
  for (const [, langs] of dictRoots) {
    if (!langs.ru || !langs.uz) continue;
    for (const [key, v] of Object.entries(langs.ru.flat)) {
      if (!PLURAL.test(key)) continue;
      const k = `${langs.uz.file}|${key.replace(PLURAL, "")}`;
      if (!(forms.get(k) ?? []).includes(v.text)) forms.set(k, [...(forms.get(k) ?? []), v.text]);
    }
  }
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    if (typeof e.uz !== "string" || !e.uz.trim() || isTechnical(e.uz)) continue;
    if (PLURAL.test(e.key)) e.ruForms = forms.get(`${e.file}|${e.key.replace(PLURAL, "")}`) ?? null;
    const id = `${e.file}:${e.key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, surface: surfaceOf(e.file), priority: priorityOf(e), ...e, checks: checksOf(e) });
  }
  out.sort((a, b) => a.priority - b.priority || SURFACE_ORDER.indexOf(a.surface) - SURFACE_ORDER.indexOf(b.surface) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.key.localeCompare(b.key));
  return { entries: out, errors, files: files.length };
}

// ---------------------------------------------------------------- output

const hashText = (s) => "sha256:" + crypto.createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

export function readBaseline(file = BASELINE) {
  if (!fs.existsSync(file)) return null;
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  if (j.schema !== "gargona.uz-proofread/1") throw new Error(`${file}: not a gargona.uz-proofread/1 file`);
  return j;
}

export function statusOf(e, baseline) {
  if (!baseline) return "new";
  const h = baseline.strings[e.id];
  return h == null ? "new" : h === hashText(e.uz) ? "same" : "changed";
}

const cellMd = (s) => (s == null ? "—" : String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>"));

export function renderMarkdown({ entries, errors }, { baseline = null } = {}) {
  const toRead = entries.filter((e) => statusOf(e, baseline) !== "same");
  const flagged = toRead.filter((e) => e.checks.some((c) => !/русский источник не найден/.test(c)));
  const groups = new Map();
  for (const e of toRead) {
    const k = `${e.priority}|${e.surface}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const wordCount = (list) => list.reduce((n, e) => n + words(e.uz), 0);
  const minutes = (list) => Math.max(1, Math.round(wordCount(list) / WORDS_PER_MINUTE));
  const lines = [
    "# Узбекские строки беты — к вычитке носителем",
    "",
    "<!-- Генерируется: node docs/legal/uz-beta/extract.mjs. Не правьте этот файл: правки — в strings.csv (столбцы uz_fixed",
    "     и comment) или прямо здесь в тексте письма; потоки переносят их в исходники и запускают --mark-proofread. -->",
    "",
    `Строк к вычитке: **${toRead.length}**${baseline ? ` (новые и изменённые после вычитки ${baseline.proofreadAt}; всего строк ${entries.length})` : ""}, слов ≈ ${wordCount(toRead)}. С автоматическими замечаниями: ${flagged.length}.`,
    "Как вычитывать — [README.md](README.md). Таблица для правок `strings.csv` (Excel, Google Таблицы; столбцы `priority`, `uz_fixed`, `comment`) делается при отправке: `node docs/legal/uz-beta/extract.mjs --csv`.",
    "",
    "## Сводка",
    "",
    `Время — оценка при ≈ ${WORDS_PER_MINUTE} словах в минуту со сверкой с русским (двуязычная вычитка — 25–40 слов в минуту); начинайте с приоритета 1.`,
    "",
    "| Приоритет | Где | Строк | Слов | ≈ мин | С замечаниями |",
    "|---|---|---|---|---|---|",
    ...[...groups].map(([k, list]) => `| ${k.split("|")[0]} | ${k.split("|")[1]} | ${list.length} | ${wordCount(list)} | ${minutes(list)} | ${list.filter((e) => flagged.includes(e)).length} |`),
    ...Object.keys(PRIORITIES).map((p) => {
      const list = toRead.filter((e) => String(e.priority) === p);
      const m = list.length ? minutes(list) : 0;
      return `| **${p}** | **всего** | **${list.length}** | **${wordCount(list)}** | **${m}${hoursText(m)}** | |`;
    }),
    "",
  ];
  if (errors.length) lines.push("Файлы, которые не удалось разобрать (их строки сюда не вошли):", ...errors.map((x) => `- ${x}`), "");
  if (flagged.length) {
    lines.push("## Автоматические замечания", "", "Подсказки, а не приговор: носитель решает сам.", "", "| Строка | Oʻzbekcha | Замечание |", "|---|---|---|");
    for (const e of flagged) lines.push(`| \`${cellMd(e.id)}\` | ${cellMd(e.uz)} | ${cellMd(e.checks.filter((c) => !/русский источник не найден/.test(c)).join("; "))} |`);
    lines.push("");
  }
  let prio = null;
  for (const [k, list] of groups) {
    const [p, s] = k.split("|");
    if (p !== prio) {
      prio = p;
      lines.push(`# ${PRIORITIES[p]}`, "");
    }
    lines.push(`## ${s}`, "");
    let file = null;
    let section = null;
    for (const e of list) {
      if (e.file !== file) {
        if (file) lines.push("");
        file = e.file;
        section = null;
        lines.push(`### \`${e.file}\``, "", "| Ключ | Русский | English | Oʻzbekcha |", "|---|---|---|---|");
      }
      if (e.section && e.section !== section) {
        section = e.section;
        lines.push(`| **${cellMd(e.section)}** | | | |`);
      }
      const mark = statusOf(e, baseline) === "changed" ? " ✎" : "";
      lines.push(`| \`${cellMd(e.key)}\`${mark} | ${cellMd(e.ru)} | ${cellMd(e.en)} | ${cellMd(e.uz)} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function renderCsv({ entries }, { baseline = null } = {}) {
  const head = ["id", "priority", "status", "surface", "file", "line", "key", "section", "ru", "en", "uz", "checks", "uz_fixed", "comment"];
  const rows = entries.map((e) => [e.id, e.priority, statusOf(e, baseline), e.surface, e.file, e.line ?? "", e.key, e.section ?? "", e.ru ?? "", e.en ?? "", e.uz, e.checks.join("; "), "", ""]);
  return "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** A CSV table (RFC 4180, as Excel and Google Sheets save it) as objects by header; a byte-order mark is ignored. */
export function parseTable(text) {
  const src = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const body = rows.filter((r) => r.some((x) => x !== ""));
  if (!body.length) return [];
  const head = body[0].map((h) => h.trim());
  return body.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const sameText = (a, b) => String(a ?? "").replace(/\r\n?/g, "\n") === String(b ?? "").replace(/\r\n?/g, "\n");

/**
 * The baseline after a native speaker's pass, from the table that was SENT (`sentRows`: strings.csv as returned,
 * with uz_fixed): a string is recorded as proofread only when it was in the table and its current text is the
 * correction (uz_fixed) or, when nothing was corrected, the text that was sent. A string added or changed by
 * another stream after the table went out is not marked: it is listed and shows up in the next strings.md.
 * Earlier proofread strings (`previous`) are kept. Returns { baseline, marked, notMarked: [{ id, why }] }.
 */
export function markProofread({ entries }, { sentRows, previous = null, now = new Date().toISOString().slice(0, 10) } = {}) {
  if (!Array.isArray(sentRows)) throw new Error("--mark-proofread <strings.csv>: the table that was sent to the proofreader (with uz_fixed)");
  const byId = new Map(entries.map((e) => [e.id, e]));
  const strings = { ...(previous?.strings ?? {}) };
  const notMarked = [];
  let marked = 0;
  for (const r of sentRows) {
    if (!r.id) continue;
    const e = byId.get(r.id);
    if (!e) {
      notMarked.push({ id: r.id, why: "no such string any more (removed or its key renamed)" });
      continue;
    }
    const fixed = String(r.uz_fixed ?? "").trim() ? r.uz_fixed : null;
    if (sameText(e.uz, fixed ?? r.uz)) {
      strings[e.id] = hashText(e.uz);
      marked++;
    } else notMarked.push({ id: r.id, why: fixed ? "the correction (uz_fixed) is not in the source yet" : "the text changed after the table was sent" });
  }
  const baseline = { schema: "gargona.uz-proofread/1", note: "Strings a native speaker has proofread (id → hash of the Uzbek text). Written by extract.mjs --mark-proofread <strings.csv> after the corrections are applied: only strings of the sent table whose current text is the corrected (or sent) one; the next strings.md lists only new and changed strings.", proofreadAt: now, strings: Object.fromEntries(Object.entries(strings).sort(([a], [b]) => a.localeCompare(b))) };
  return { baseline, marked, notMarked };
}

// ---------------------------------------------------------------- CLI

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  try {
    const res = extractAll();
    const baseline = readBaseline();
    if (argv.includes("--mark-proofread")) {
      const file = argv[argv.indexOf("--mark-proofread") + 1];
      if (!file || file.startsWith("--")) throw new Error("--mark-proofread <strings.csv>: the table that was sent to the proofreader (with uz_fixed), not the current strings");
      const { baseline: next, marked, notMarked } = markProofread(res, { sentRows: parseTable(fs.readFileSync(file, "utf8")), previous: baseline });
      fs.writeFileSync(BASELINE, JSON.stringify(next, null, 2) + "\n");
      console.log(`recorded ${marked} proofread strings in ${path.relative(process.cwd(), BASELINE)} (${Object.keys(next.strings).length} in all)`);
      if (notMarked.length) console.log(`not marked (${notMarked.length}) — they stay in the next strings.md:\n${notMarked.map((x) => `  ${x.id}: ${x.why}`).join("\n")}`);
      process.exit(0);
    }
    const md = renderMarkdown(res, { baseline });
    if (argv.includes("--check")) {
      const stale = !fs.existsSync(OUT_MD) || fs.readFileSync(OUT_MD, "utf8") !== md;
      console.log(stale ? "✗ out of date: strings.md — run node docs/legal/uz-beta/extract.mjs" : `✓ ${res.entries.length} Uzbek strings, strings.md up to date`);
      process.exit(stale ? 1 : 0);
    }
    fs.writeFileSync(OUT_MD, md);
    // the table for the proofreader is made when the file is sent (it is large and not kept in git: .gitignore)
    if (argv.includes("--csv")) fs.writeFileSync(OUT_CSV, renderCsv(res, { baseline }));
    const flagged = res.entries.filter((e) => e.checks.some((c) => !/русский источник не найден/.test(c))).length;
    console.log(`wrote strings.md${argv.includes("--csv") ? " and strings.csv" : ""}: ${res.entries.length} Uzbek strings from ${res.files} files, ${flagged} with automatic remarks${res.errors.length ? `; ${res.errors.length} file(s) not parsed` : ""}`);
  } catch (e) {
    console.error(`uz strings: ${e.message}`);
    process.exit(2);
  }
}
