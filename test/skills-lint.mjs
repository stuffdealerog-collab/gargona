// Lint of the craft guides shipped in skills/ (E3.2, E18.1). No Electron, no network.
//   - every SKILL.md has valid frontmatter (strict YAML; name = folder, description within Claude's limits);
//   - none of the default-template phrases from note 17 §7 (and none of the variant C download paths);
//   - craft numbers (durations, sizes, levels, counts) only inside a labelled "If you have no reference
//     (fallback)" section or a facts section (runtime contract, platform, engine and tool facts); every guide
//     has the anti-template self-check; templates are offered only on request or in Быстрый; workflows are
//     called Спиры;
//   - the runtime contract in the motion guide matches the motion head (GSAP plugins, CDN hosts, the gargona
//     API, the bundled fonts); every tool a guide names exists, and every parameter named with a tool
//     ("`tool` with `param`", "`tool` (`param`", "`tool param: value`", "`param: value`" after the tool)
//     exists in that tool's zod schema in src/mcp, with enum and boolean values checked;
//   - glyph coverage of the bundled fonts (Russian, Uzbek Latin with ʻ U+02BB and ʼ U+02BC, Uzbek
//     Cyrillic) is read from the font files themselves and must match the table in the guide;
//   - docs/bench/guides-v1 is byte for byte the skills/ of commit 4930bed (the benchmark's "before" guides).
//
//   node test/skills-lint.mjs                  lint skills/
//   node test/skills-lint.mjs --dir <folder>   lint another folder of guides (findings only)
//   node test/skills-lint.mjs --fonts <dir>    also print glyph coverage of the .woff2/.ttf/.otf files in <dir>
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);

/** js-yaml (the strict parser); without it a strict subset check of plain `key: value` lines runs instead. */
let yaml = null;
try {
  yaml = createRequire(import.meta.url)("js-yaml");
} catch {
  /* not installed */
}

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const section = (s) => console.log(`\n== ${s}`);

// ---------------------------------------------------------------- rules

/**
 * Default-template phrases (17 §7), the old template-first hints and variant C download paths (22 §4.7–4.8).
 * `mention: true` rules ignore code spans and «quoted» words: naming an old word is not using it.
 */
const FORBIDDEN = [
  { id: "M1-entrances", re: /entrances?\s+0[.,]\d+\s*[–-]\s*0[.,]\d+\s*s/i, why: "one entrance timing for every element (17 §7, М1)" },
  { id: "M1-entrance-range", re: /0[.,]4\s*[–-]\s*0[.,]9\s*s/, why: "the 0.4–0.9 s entrance range of 17 §7 (М1), however it is phrased" },
  { id: "M4-glass-panel", re: /panel with backdrop[- ]blur/i, why: "a glass panel as the default contrast fix (М4)" },
  { id: "M11-fake-blur", re: /motion blur feel|`?filter:\s*blur\(\)`?\s+during fast moves/i, why: "a uniform blur passed off as motion blur (М11)" },
  { id: "V5-orbit", re: /slow orbit\s*\(|turns per \d/i, why: "one orbit speed for every 3D shot (В5)" },
  { id: "M5-inter-first", re: /fonts?\b[^\n]*:\s*Inter Variable,/i, why: "Inter first in a font list (М5)" },
  { id: "T10-punch-ins", re: /alternate punch-ins|on every other segment/i, why: "zoom on a schedule (Т10)" },
  { id: "T1-cadence", re: /new visual information every/i, why: "cutting to a metronome (Т1)" },
  { id: "T6-literal-broll", re: /literal first,? then metaphor/i, why: "keyword b-roll (Т6)" },
  { id: "V5-kenburns-alternate", re: /alternate directions/i, why: "Ken Burns direction by rotation, not by meaning (В5)" },
  { id: "N2-captions-default", re: /captions always/i, why: "one caption style by default (Н2)" },
  { id: "M5-titles-templates", re: /titles?(?: and names)? via motion templates/i, why: "titles from templates by default (М4, М5)" },
  { id: "Z3-whoosh", re: /whoosh on every/i, why: "a whoosh on every transition (З3)" },
  { id: "Z3-hit", re: /impact\/hit on\b/i, why: "a hit on every title landing (З3)" },
  { id: "templates-default", re: /\(`?motion_templates`?\) are good starting points|start from `?motion_templates`? if one fits|use `?motion_templates`? for fast standard graphics/i, why: "templates as the default path (17 §7, MCP hints)" },
  { id: "C-downloader", re: /yt-?dlp/i, why: "variant C: no downloader in Gargona (22 §4.7)" },
  { id: "C-cookies", re: /GARGONA_YT_COOKIES_FROM_BROWSER|browser cookies/i, why: "variant C: no cookies, no way around YouTube's checks (22 §3.11)" },
  { id: "C-deep-watch", re: /depth:\s*"(?:study|deep)"|\(default `study`\)/i, why: "variant C: no study/deep watch of other people's videos (22 §4.7)" },
  { id: "C-watch-page", re: /most[- ]replayed|heatmap|storyboard (?:preview )?sheet/i, why: "variant C: nothing read from youtube.com watch pages (22 §4.7)" },
  { id: "C-update-downloader", re: /updateYtDlp/i, why: "variant C: the downloader update is removed (22 §4.7)" },
  { id: "old-workflow-name", re: /\brecipes?\b|рецепт/i, mention: true, why: "workflows are Спиры, nodes are Узлы (19); code identifiers and «quoted» old words are fine" },
];

const NUM_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)";
/** Craft numbers: allowed only in fallback and facts sections, never as a hidden preset in prose. */
const CRAFT_NUMBERS = [
  /(?<![\w.:])\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?\s*(?:ms|s|sec|secs|seconds?)\b/i,
  /\d+(?:[.,]\d+)?\s*px\b/i,
  /\d+(?:[.,]\d+)?\s*(?:dB|dBFS|dBTP|LU|LUFS)\b/,
  /\d+(?:[.,]\d+)?\s*%/,
  /\b\d+\s*frames?\b/i,
  /\b\d+[.,]\d+\s*[–-]\s*\d+[.,]\d+\b/,
  /-?\d*[.,]\d+\s*em\b/,
  /\d+(?:[.,]\d+)?\s*turns?\b/i,
  /\d+\s*k?Hz\b/,
  /\bevery\s+\d+/i,
  // counts: "at least 3", "≤ 60", "3 of these 6", "three to five", "10–20 ideas", "top 3", "three days"
  new RegExp(`\\b(?:at least|at most|no more than|not more than|up to|top)\\s+(?:\\d+|${NUM_WORD})\\b`, "i"),
  /[≤≥]\s*\d/,
  /\b\d+\s+of\s+(?:these|the|them)\s+\d+\b/i,
  new RegExp(`\\b${NUM_WORD}\\s+(?:to|[–-])\\s+${NUM_WORD}\\b`, "i"),
  new RegExp(`\\b(?:\\d+|${NUM_WORD})\\s+(?:days?|weeks?|months?)\\b`, "i"),
  /\b\d+(?:\s*[–-]\s*\d+)?\s*(?:characters?|chars|words?|elements?|ideas?|phrasings?|items?|lines?|references?|surfaces?)\b/i,
];

const FALLBACK_HEADING = /^If you have no reference \(fallback\)$/;
const FALLBACK_NOTE = /^_Only when the brief, the brand kit, the references and the creator's own work give you nothing\./;
const FACTS_HEADING = /^(Runtime contract|Platform facts|Engine facts|Tool facts)\b/;
const CHECK_HEADING = /^Anti-template self-check\b/;
const TEMPLATE_RULE = /templates?\b[^\n]*only when the creator asks for (?:one|a template|them)[\s\S]{0,60}?(?:Быстрый|Fast)/i;
const TOOL_PREFIX = /`((?:editor|media|timeline|motion|storyboard|notes|refs|brand|captions|export|history|markers|playback|project|selection|tools|youtube|channel|style|telegram|web|research|ideas|gaze|heads|gargona|montage|job|link|craft)_[a-z0-9_]+)`/g;

// ---------------------------------------------------------------- guide parsing

/** Strict frontmatter: js-yaml when present, else plain `key: value` lines with YAML's plain-scalar rules. */
function parseFrontmatter(text) {
  if (yaml) {
    try {
      const v = yaml.load(text);
      if (!v || typeof v !== "object" || Array.isArray(v)) return { keys: {}, error: "not a mapping" };
      return { keys: v, parser: "js-yaml" };
    } catch (e) {
      return { keys: {}, error: String(e.message || e).split("\n")[0], parser: "js-yaml" };
    }
  }
  const keys = {};
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const m = line.match(/^([a-zA-Z][\w-]*):(?:\s+(.*))?$/);
    if (!m) return { keys, error: `not a plain "key: value" line: ${line.slice(0, 60)}`, parser: "subset" };
    if (m[1] in keys) return { keys, error: `duplicate key ${m[1]}`, parser: "subset" };
    let v = (m[2] || "").trim();
    const quoted = v.match(/^"((?:[^"\\]|\\.)*)"$|^'((?:[^']|'')*)'$/);
    if (quoted) v = quoted[1] !== undefined ? JSON.parse(`"${quoted[1]}"`) : quoted[2].replace(/''/g, "'");
    else if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(v) || /: |\s#/.test(v) || v.endsWith(":")) return { keys, error: `${m[1]}: plain scalar YAML would misread (quote it)`, parser: "subset" };
    keys[m[1]] = v;
  }
  return { keys, parser: "subset" };
}

function parseGuideText(rawIn, file, folder) {
  const raw = rawIn.replace(/\r\n/g, "\n");
  const fm = { ok: false, keys: {}, error: "", parser: "" };
  let bodyStart = 0;
  if (raw.startsWith("---\n")) {
    const end = raw.indexOf("\n---\n", 4);
    if (end > 0) {
      Object.assign(fm, { ok: true }, parseFrontmatter(raw.slice(4, end)));
      bodyStart = raw.slice(0, end + 5).split("\n").length - 1;
    }
  }
  const lines = raw.split("\n");
  const out = [];
  const stack = []; // {level, kind, heading}
  let inCode = false;
  for (let i = bodyStart; i < lines.length; i++) {
    const text = lines[i];
    if (/^\s*```/.test(text)) {
      inCode = !inCode;
      out.push({ n: i + 1, text, code: true, kind: stack.length ? stack[stack.length - 1].kind : "other", heading: null });
      continue;
    }
    const h = !inCode && text.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const title = h[2].trim();
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const parent = stack.length ? stack[stack.length - 1].kind : "other";
      const kind = FALLBACK_HEADING.test(title) ? "fallback" : FACTS_HEADING.test(title) ? "facts" : CHECK_HEADING.test(title) ? "check" : parent;
      stack.push({ level, kind, heading: title });
      out.push({ n: i + 1, text, code: false, kind, heading: title });
      continue;
    }
    out.push({ n: i + 1, text, code: inCode, kind: stack.length ? stack[stack.length - 1].kind : "other", heading: null });
  }
  return { file, folder, raw, fm, lines: out, headings: out.filter((l) => l.heading) };
}

const parseGuide = (file) => parseGuideText(fs.readFileSync(file, "utf8"), file, path.basename(path.dirname(file)));

/** Findings of the content rules (forbidden phrases, numbers outside fallback/facts). */
function contentFindings(g) {
  const found = [];
  for (const l of g.lines) {
    const plain = l.text.replace(/`[^`]*`/g, "").replace(/«[^»]*»/g, "");
    for (const f of FORBIDDEN) if (f.re.test(f.mention ? plain : l.text)) found.push({ rule: f.id, line: l.n, text: l.text.trim(), why: f.why });
    if (l.code || l.heading || l.kind === "fallback" || l.kind === "facts") continue;
    for (const re of CRAFT_NUMBERS) {
      const m = l.text.match(re);
      if (m) {
        found.push({ rule: "craft-number", line: l.n, text: m[0], why: "a craft number outside a fallback or facts section" });
        break;
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------- MCP tool schemas (src/mcp/*.ts)

/** Index just past the string or template literal that starts at i. */
function skipString(src, i) {
  const q = src[i++];
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") i += 2;
    else if (q === "`" && c === "$" && src[i + 1] === "{") i = skipGroup(src, i + 1);
    else if (c === q) return i + 1;
    else i++;
  }
  return i;
}

/** Index just past the bracket group ( [ { that starts at i (strings and comments skipped). */
function skipGroup(src, i) {
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 ? src.length : nl;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i) + 2;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) return i + 1;
    i++;
  }
  return i;
}

/** Split text on commas at depth 0 (or the arguments of the call whose "(" is at `open`, up to `max`). */
function splitTop(text, open = -1, max = Infinity) {
  const parts = [];
  let start = open + 1;
  let i = open + 1;
  while (i < text.length && parts.length < max) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") i = skipString(text, i);
    else if ("([{".includes(c)) i = skipGroup(text, i);
    else if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
    else if (c === "," || (open >= 0 && c === ")")) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
      if (c === ")") return parts;
      i++;
    } else i++;
  }
  if (open < 0 && start < text.length) parts.push(text.slice(start).trim());
  return parts;
}

/** The initialiser of `const name = …` in src (up to its top-level ";"). */
function constInit(name, src) {
  const m = new RegExp(`(?:const|let|var)\\s+${name}\\b[^=;]*=\\s*`).exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  while (i < src.length && src[i] !== ";") i = "([{\"'`".includes(src[i]) ? ("([{".includes(src[i]) ? skipGroup(src, i) : skipString(src, i)) : i + 1;
  return src.slice(start, i).trim();
}

/** Keys and enum values nested anywhere in a zod value (z.array(ideaShape) → title, status, "storyboarded"…). */
function nestedNames(v, src, depth = 0, out = { keys: new Set(), values: new Set() }) {
  if (depth > 3 || !v) return out;
  for (const m of v.matchAll(/z\.enum\(\s*\[([^\]]*)\]/g)) for (const s of m[1].matchAll(/"([^"]*)"|'([^']*)'/g)) out.values.add(s[1] ?? s[2]);
  for (const m of v.matchAll(/(?:[{,]\s*)([A-Za-z_$][\w$]*)\s*:\s*z\./g)) out.keys.add(m[1]);
  for (const m of v.matchAll(/\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) if (!/^z$/.test(m[1])) nestedNames(constInit(m[1], src), src, depth + 1, out);
  return out;
}

/** What a zod value allows: enum values and booleans are checked, the rest is "other". */
function valueType(v, src) {
  v = v.trim();
  if (/^[A-Za-z_$][\w$]*$/.test(v)) return valueType(constInit(v, src) || "", src);
  const en = v.match(/^z\.enum\(\s*\[/);
  if (en) {
    const end = skipGroup(v, v.indexOf("["));
    return { type: "enum", values: [...v.slice(0, end).matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]) };
  }
  if (/^z\.boolean\(/.test(v)) return { type: "boolean" };
  return { type: "other", nested: nestedNames(v, src) };
}

/** Keys of an object-literal shape, following spreads of shapes declared in the same file. */
function shapeKeys(text, src, depth = 0) {
  const out = new Map();
  text = text.trim();
  if (depth > 4) return out;
  if (/^[A-Za-z_$][\w$]*$/.test(text)) return shapeKeys(constInit(text, src) || "", src, depth + 1);
  if (text.startsWith("z.object(")) text = text.slice(text.indexOf("{"));
  if (!text.startsWith("{")) return out;
  const body = text.slice(1, skipGroup(text, 0) - 1);
  for (const seg of splitTop(body)) {
    let m;
    if (!seg) continue;
    if (seg.startsWith("...")) {
      const ref = (m = seg.match(/Object\.entries\(\s*([A-Za-z_$][\w$]*)\s*\)/)) ? m[1] : (m = seg.match(/^\.\.\.\s*([A-Za-z_$][\w$]*)$/)) ? m[1] : null;
      if (ref) for (const [k, v] of shapeKeys(ref, src, depth + 1)) out.set(k, v);
    } else if ((m = seg.match(/^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*:\s*([\s\S]*)$/))) out.set(m[1] || m[2] || m[3], valueType(m[4], src));
    else if ((m = seg.match(/^([A-Za-z_$][\w$]*)$/))) out.set(m[1], valueType(m[1], src));
  }
  return out;
}

/** Every MCP tool with its parameters: name → { keys: Map(key → {type, values}), freeform }. */
function mcpToolSchemas() {
  const dir = path.join(root, "src/mcp");
  const tools = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/\b(?:T|tool|registerTool)\(\s*"([a-z][a-z0-9_]+)"/g)) {
      const open = m.index + m[0].indexOf("(");
      const args = splitTop(src, open, 3);
      const keys = args[2] ? shapeKeys(args[2], src) : new Map();
      // A tool that takes free-form arguments (tools_ffmpeg `args`): words after it are its values.
      tools.set(m[1], { keys, freeform: keys.has("args") });
    }
  }
  // The craft judge's tool is defined next to the judge (src/craft/signals/tool.ts: CRAFT_REVIEW_TOOL and its zod
  // shape craftReviewShape) and registered by the MCP server from there (E1.2): read its name and parameters too.
  const craft = path.join(root, "src/craft/signals/tool.ts");
  if (fs.existsSync(craft)) {
    const src = fs.readFileSync(craft, "utf8");
    const name = src.match(/CRAFT_REVIEW_TOOL\s*=\s*\{\s*name:\s*"([a-z][a-z0-9_]+)"/)?.[1];
    const fn = /export function craftReviewShape\([^)]*\)[^{]*\{\s*return\s*/.exec(src);
    if (name && fn) {
      const open = fn.index + fn[0].length;
      tools.set(name, { keys: shapeKeys(src.slice(open, skipGroup(src, open)), src), freeform: false });
    }
  }
  return tools;
}

/** Keys inside a record parameter that a template defines (captions_generate `params` → captions.html). */
function recordSubkeys() {
  const out = new Map();
  try {
    const html = fs.readFileSync(path.join(root, "assets/motion/templates/captions.html"), "utf8");
    const json = JSON.parse(html.match(/<script type="application\/json" id="gargona-template">([\s\S]*?)<\/script>/)[1]);
    out.set("captions_generate.params", new Set(Object.keys(json.params || {}).filter((k) => k !== "phrases")));
  } catch {
    /* template missing: sub-keys are not checked */
  }
  return out;
}

/** Paragraphs, list items and table cells of a guide (code and headings left out), with their first line. */
function textBlocks(g) {
  const blocks = [];
  let cur = null;
  const flush = () => {
    if (cur) blocks.push(cur);
    cur = null;
  };
  for (const l of g.lines) {
    if (l.code || l.heading || !l.text.trim()) {
      flush();
      continue;
    }
    if (l.text.trim().startsWith("|")) {
      flush();
      for (const cell of l.text.split("|").slice(1, -1)) if (cell.trim()) blocks.push({ n: l.n, text: cell.trim() });
      continue;
    }
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(l.text)) flush();
    if (cur) cur.text += " " + l.text.trim();
    else cur = { n: l.n, text: l.text.trim() };
  }
  flush();
  return blocks;
}

/** Sentences of a block (split after . ! ? outside code spans). */
function sentences(text) {
  const out = [];
  let start = 0;
  let code = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "`") code = !code;
    else if (!code && ".!?".includes(text[i]) && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Field names and enum values nested in a tool's parameters (accepted for bare names and fields). */
const nested = (sc) =>
  (sc.nested ??= [...sc.keys.values()].reduce(
    (acc, k) => {
      for (const x of k.nested?.keys || []) acc.keys.add(x);
      for (const x of k.nested?.values || []) acc.values.add(x);
      return acc;
    },
    { keys: new Set(), values: new Set() },
  ));

const unquote = (v) => v.trim().replace(/^"(.*)"$|^'(.*)'$/, (_, a, b) => a ?? b);

/**
 * Parameters named together with a tool. A tool group (`a` and `b`) lasts to the next tool in the sentence.
 * Checked: `name: value` / `name=value` after the tool, `tool name: value` in one span, and bare names in a
 * construct — right after the tool or in "(", after "with", "takes", "pass" or "set", and lists that continue
 * them. Bare names may also be enum values of the tool. Sub-keys of a record (captions `params` (`font`, …))
 * are checked against the template that defines them.
 */
function paramFindings(g, schemas, subkeys) {
  const found = [];
  let checked = 0;
  for (const block of textBlocks(g)) {
    for (const s of sentences(block.text)) {
      let group = [];
      let prev = null; // "tool" | "toolargs" | "param" | null
      let lastEnd = 0;
      let sub = null; // the Set of sub-keys being listed
      const report = (tool, what) => found.push({ line: block.n, tool, what });
      const checkKey = (tool, key, value) => {
        const sc = schemas.get(tool);
        if (!sc || sc.freeform) return;
        checked++;
        const k = sc.keys.get(key);
        if (!k && nested(sc).keys.has(key)) return; // a field inside an array or object parameter
        if (!k) return report(tool, `has no parameter \`${key}\``);
        if (value === undefined) return;
        const v = unquote(value);
        if (k.type === "enum" && !k.values.includes(v)) report(tool, `\`${key}\` is one of ${k.values.join(" | ")}, not "${v}"`);
        if (k.type === "boolean" && !/^(?:true|false)$/.test(v)) report(tool, `\`${key}\` is true or false, not ${v}`);
      };
      const checkBare = (tool, word) => {
        const sc = schemas.get(tool);
        if (!sc || sc.freeform) return;
        checked++;
        if (sc.keys.has(word) || [...sc.keys.values()].some((k) => k.type === "enum" && k.values.includes(word))) return;
        if (nested(sc).keys.has(word) || nested(sc).values.has(word)) return;
        report(tool, `has no parameter or value \`${word}\``);
      };
      for (const t of s.matchAll(/`([^`]+)`/g)) {
        const between = s.slice(lastEnd, t.index);
        lastEnd = t.index + t[0].length;
        const inner = t[1].trim();
        const head = inner.match(/^([a-z]+_[a-z0-9_]+)(?:\s+(.+))?$/);
        if (head && schemas.has(head[1])) {
          group = prev === "tool" && !head[2] && /^\s*(?:,|and|or|\/)\s*$/.test(between) ? [...group, head[1]] : [head[1]];
          if (head[2]) {
            const asg = [...head[2].matchAll(/([A-Za-z_]\w*)\s*(?::|=)\s*("[^"]*"|'[^']*'|[^\s,]+)/g)];
            if (asg.length) for (const a of asg) checkKey(head[1], a[1], a[2]);
            else for (const w of head[2].split(/[\s,]+/).filter(Boolean)) checkBare(head[1], w);
          }
          prev = head[2] ? "toolargs" : "tool"; // a span with its own arguments starts no list
          sub = null;
          continue;
        }
        if (!group.length) continue;
        const asg = inner.match(/^([A-Za-z_]\w*)\s*(?::(?!\/\/)|=)\s*(.+)$/);
        if (asg) {
          for (const tool of group) checkKey(tool, asg[1], asg[2]);
          prev = "param";
          sub = null;
          continue;
        }
        if (!/^[A-Za-z_]\w*$/.test(inner)) {
          prev = null;
          continue;
        }
        if (sub && /^\s*(?:[(:,/]|and|or)\s*$/.test(between)) {
          checked++;
          if (!sub.set.has(inner)) report(sub.tool, `\`${sub.key}\` has no key \`${inner}\` (${[...sub.set].join(", ")})`);
          continue;
        }
        sub = null;
        const construct =
          (prev === "tool" && /^\s*\(?\s*$/.test(between)) ||
          (prev === "param" && /^\s*(?:,|and|or|\/|\+)\s*$/.test(between)) ||
          /\b(?:with|takes?|pass|set)\b[^`()]*$/.test(between);
        const own = group.some((tool) => schemas.get(tool)?.keys.has(inner));
        if (construct || own) {
          for (const tool of group) checkBare(tool, inner);
          prev = "param";
          const tool = group.find((x) => subkeys.has(`${x}.${inner}`));
          if (tool) sub = { tool, key: inner, set: subkeys.get(`${tool}.${inner}`) };
        } else prev = null;
      }
    }
  }
  return { found, checked };
}

// ---------------------------------------------------------------- font files (woff2 / ttf / otf)

const WOFF2_TAGS = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"];

function base128(buf, o) {
  let v = 0;
  for (let i = 0; i < 5; i++) {
    const b = buf[o.p++];
    v = v * 128 + (b & 0x7f);
    if (!(b & 0x80)) return v;
  }
  throw new Error("bad UIntBase128");
}

/** The cmap table of a WOFF2 or SFNT (TrueType / OpenType) font. WOFF2 never transforms cmap. */
function cmapTable(buf) {
  const sig = buf.toString("latin1", 0, 4);
  if (sig === "wOF2") {
    const count = buf.readUInt16BE(12);
    const compressed = buf.readUInt32BE(20);
    const o = { p: 48 };
    const dir = [];
    for (let i = 0; i < count; i++) {
      const flags = buf[o.p++];
      const idx = flags & 0x3f;
      let tag = WOFF2_TAGS[idx];
      if (idx === 63) {
        tag = buf.toString("latin1", o.p, o.p + 4);
        o.p += 4;
      }
      const orig = base128(buf, o);
      const transformed = tag === "glyf" || tag === "loca" ? flags >> 6 === 0 : flags >> 6 !== 0;
      dir.push({ tag, len: transformed ? base128(buf, o) : orig });
    }
    if (buf.toString("latin1", 4, 8) === "ttcf") throw new Error("font collections are not supported");
    const data = zlib.brotliDecompressSync(buf.subarray(o.p, o.p + compressed));
    let off = 0;
    for (const t of dir) {
      if (t.tag === "cmap") return data.subarray(off, off + t.len);
      off += t.len;
    }
    return null;
  }
  if (sig === "wOFF") throw new Error("WOFF 1 is not supported: pass the .woff2, .ttf or .otf");
  const count = buf.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const rec = 12 + i * 16;
    if (buf.toString("latin1", rec, rec + 4) === "cmap") return buf.subarray(buf.readUInt32BE(rec + 8), buf.readUInt32BE(rec + 8) + buf.readUInt32BE(rec + 12));
  }
  return null;
}

/** Code points mapped to a real glyph (Unicode subtables, formats 4 and 12). */
function codePoints(cmap) {
  const out = new Set();
  const n = cmap.readUInt16BE(2);
  for (let i = 0; i < n; i++) {
    const pid = cmap.readUInt16BE(4 + i * 8);
    const off = cmap.readUInt32BE(8 + i * 8);
    if (pid !== 0 && pid !== 3) continue;
    const fmt = cmap.readUInt16BE(off);
    if (fmt === 12) {
      const groups = cmap.readUInt32BE(off + 12);
      for (let g = 0; g < groups; g++) {
        const s = cmap.readUInt32BE(off + 16 + g * 12);
        const e = cmap.readUInt32BE(off + 20 + g * 12);
        const gid = cmap.readUInt32BE(off + 24 + g * 12);
        for (let c = s; c <= e && c - s < 0x30000; c++) if (gid + (c - s)) out.add(c);
      }
    } else if (fmt === 4) {
      const segX2 = cmap.readUInt16BE(off + 6);
      const ends = off + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = cmap.readUInt16BE(ends + s * 2);
        const start = cmap.readUInt16BE(starts + s * 2);
        const delta = cmap.readInt16BE(deltas + s * 2);
        const ro = cmap.readUInt16BE(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let gid = ro ? cmap.readUInt16BE(ranges + s * 2 + ro + (c - start) * 2) : c;
          if (ro && !gid) continue;
          gid = (gid + delta) & 0xffff;
          if (gid) out.add(c);
        }
      }
    }
  }
  return out;
}

const RU = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя";
const SCRIPTS = {
  russian: RU,
  uzLatin: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzʻʼ",
  uzCyrillic: "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЪЬЭЮЯабвгдеёжзийклмнопрстуфхцчшъьэюяЎўҚқҒғҲҳ",
};

function coverage(set) {
  const res = {};
  for (const [k, chars] of Object.entries(SCRIPTS)) {
    const missing = [...new Set(chars)].filter((ch) => !set.has(ch.codePointAt(0)));
    res[k] = { ok: missing.length === 0, missing: missing.join("") };
  }
  return res;
}

function fontFileSet(files) {
  const set = new Set();
  for (const f of files) {
    const cm = cmapTable(fs.readFileSync(f));
    if (cm) for (const c of codePoints(cm)) set.add(c);
  }
  return set;
}

// ---------------------------------------------------------------- motion head facts

function motionHostFacts() {
  const src = fs.readFileSync(path.join(root, "src/main/motion-host.ts"), "utf8");
  const arr = (name) => {
    const m = src.match(new RegExp(`const ${name}(?::[^=]+)? = \\[([\\s\\S]*?)\\];`));
    return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
  };
  return { plugins: arr("GSAP_PLUGINS"), packages: arr("FONT_PACKAGES"), fonts: arr("MOTION_FONTS"), cdns: arr("CDN_HOSTS").map((u) => new URL(u).host) };
}

/** The composition API: `core` is the `var g = {…}` object a guide must document; `all` adds members the
 *  runtime attaches later (`g.name = …`, e.g. read-only helpers for Gargona's own checks). */
function runtimeApi() {
  const src = fs.readFileSync(path.join(root, "assets/motion/runtime.js"), "utf8");
  const block = src.match(/var g = \{([\s\S]*?)\n  \};/);
  const core = block ? [...block[1].matchAll(/^\s*(?:get\s+)?([a-zA-Z]+)\s*(?:\(\)\s*\{|:)/gm)].map((m) => m[1]) : [];
  const later = [...src.matchAll(/^\s*g\.([a-zA-Z]+)\s*=/gm)].map((m) => m[1]);
  return { core, all: [...new Set([...core, ...later])] };
}

/**
 * The fonts the motion head serves, read the way it serves them (motion-host fonts(): each package's
 * index.css plus wght-italic.css when present): family from @font-face, weights from font-weight, real
 * italics from italic faces, coverage from the upright files, licence from the package's LICENSE file.
 */
function servedFonts(packages) {
  const out = new Map();
  for (const pkg of packages) {
    const dir = path.join(root, "node_modules", ...pkg.split("/"));
    const faces = [];
    for (const css of ["index.css", "wght-italic.css"]) {
      const p = path.join(dir, css);
      if (!fs.existsSync(p)) continue;
      for (const m of fs.readFileSync(p, "utf8").matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        const f = (re) => (m[1].match(re) || [])[1];
        faces.push({ family: f(/font-family:\s*['"]([^'"]+)['"]/), style: f(/font-style:\s*(\w+)/), weight: f(/font-weight:\s*([\d ]+);/), file: f(/url\(\.\/files\/([^)]+\.woff2)\)/) });
      }
    }
    const upright = faces.filter((x) => x.style !== "italic");
    const w = upright.flatMap((x) => (x.weight || "").trim().split(/\s+/).map(Number)).filter((x) => x > 0);
    const families = [...new Set(faces.map((x) => x.family))];
    let license = "";
    try {
      const text = fs.readFileSync(path.join(dir, "LICENSE"), "utf8");
      license = /SIL Open Font License,?\s+Version 1\.1/i.test(text) ? "OFL-1.1" : text.trim().split("\n")[0].slice(0, 60);
    } catch {
      license = "no LICENSE file";
    }
    out.set(families[0], {
      pkg,
      families,
      weights: w.length && Math.min(...w) !== Math.max(...w) ? `${Math.min(...w)}–${Math.max(...w)}` : String(w[0] ?? ""),
      italic: faces.some((x) => x.style === "italic"),
      license,
      cov: coverage(fontFileSet([...new Set(upright.map((x) => x.file).filter(Boolean))].map((f) => path.join(dir, "files", f)))),
    });
  }
  return out;
}

/** Rows of the markdown table whose header starts with `firstHeader`. */
function tableRows(g, firstHeader) {
  const ls = g.raw.replace(/\r\n/g, "\n").split("\n");
  const at = ls.findIndex((l) => new RegExp(`^\\|\\s*${firstHeader}\\s*\\|`).test(l));
  if (at < 0) return null;
  const header = ls[at].split("|").slice(1, -1).map((c) => c.trim());
  const rows = [];
  for (let i = at + 2; i < ls.length && ls[i].startsWith("|"); i++) rows.push(ls[i].split("|").slice(1, -1).map((c) => c.trim()));
  return { header, rows };
}

function gitShow(rev, file) {
  try {
    return execFileSync("git", ["show", `${rev}:${file}`], { cwd: root, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- run

const schemas = mcpToolSchemas();
const subkeys = recordSubkeys();
const skillsDir = opt("--dir") ? path.resolve(opt("--dir")) : path.join(root, "skills");
const files = fs
  .readdirSync(skillsDir)
  .filter((n) => fs.existsSync(path.join(skillsDir, n, "SKILL.md")))
  .map((n) => path.join(skillsDir, n, "SKILL.md"));

if (opt("--dir")) {
  // Report mode for another folder (e.g. the v1 guides kept for the benchmark).
  for (const f of files) {
    const g = parseGuide(f);
    const fd = contentFindings(g);
    const pf = paramFindings(g, schemas, subkeys).found;
    console.log(`\n${path.relative(root, f)}: ${fd.length + pf.length} finding(s)`);
    for (const x of fd) console.log(`  ${x.line}: [${x.rule}] ${x.text}`);
    for (const x of pf) console.log(`  ${x.line}: [tool-param] \`${x.tool}\` ${x.what}`);
  }
  process.exit(0);
}

const facts = motionHostFacts();
const guides = files.map(parseGuide);

section("Guides present");
ok(guides.length >= 5, `${guides.length} guides in skills/ (${guides.map((g) => g.folder).join(", ")})`);
for (const want of ["gargona-director", "gargona-editing-craft", "gargona-motion-design", "gargona-sound", "gargona-references"]) ok(guides.some((g) => g.folder === want), `${want} is shipped`);
ok(schemas.size >= 80, `${schemas.size} MCP tools read from src/mcp with their parameters`);

for (const g of guides) {
  section(g.folder);
  const name = typeof g.fm.keys.name === "string" ? g.fm.keys.name : "";
  const desc = typeof g.fm.keys.description === "string" ? g.fm.keys.description : "";
  ok(g.fm.ok && !g.fm.error, `frontmatter between --- lines is valid YAML (${g.fm.parser || "none"})${g.fm.error ? ": " + g.fm.error : ""}`);
  ok(name === g.folder && /^[a-z0-9-]{1,64}$/.test(name) && !/anthropic|claude/.test(name), `name "${name}" equals the folder and is a valid skill name`);
  ok(desc.length >= 40 && desc.length <= 1024 && !/[<>]/.test(desc), `description present, ${desc.length} chars (≤ 1024, no angle brackets)`);

  const fd = contentFindings(g);
  const phrases = fd.filter((x) => x.rule !== "craft-number");
  const numbers = fd.filter((x) => x.rule === "craft-number");
  ok(phrases.length === 0, `no default-template or download phrases${phrases.length ? ": " + phrases.map((x) => `${x.line} [${x.rule}] ${x.why}`).join("; ") : ""}`);
  ok(numbers.length === 0, `craft numbers only in fallback or facts sections${numbers.length ? ": " + numbers.map((x) => `${x.line} "${x.text}"`).join("; ") : ""}`);

  const fallbackLike = g.headings.filter((h) => /fallback|no reference|defaults?\b/i.test(h.heading));
  ok(fallbackLike.every((h) => FALLBACK_HEADING.test(h.heading)), `fallback sections use the label "If you have no reference (fallback)"${fallbackLike.filter((h) => !FALLBACK_HEADING.test(h.heading)).map((h) => ` — line ${h.n}: "${h.heading}"`).join("")}`);
  for (const h of g.headings.filter((x) => FALLBACK_HEADING.test(x.heading))) {
    const first = g.lines.find((l) => l.n > h.n && l.text.trim() !== "");
    ok(first && FALLBACK_NOTE.test(first.text.trim()), `fallback at line ${h.n} opens with the "only when … give you nothing" note`);
  }

  const check = g.headings.find((h) => CHECK_HEADING.test(h.heading));
  const checkItems = check ? g.lines.filter((l) => l.n > check.n && l.kind === "check" && /^\s*(?:-|\d+\.)\s+/.test(l.text)).length : 0;
  ok(!!check && checkItems >= 3, `anti-template self-check before delivery (${checkItems} items)`);

  const mentionsTemplates = /motion_templates|motion_from_template/.test(g.raw);
  ok(!mentionsTemplates || TEMPLATE_RULE.test(g.raw), "templates only when the creator asks for one or in Быстрый (Fast)");

  ok(!/workflow/i.test(g.raw) || /Спир/.test(g.raw), "workflows are called Спиры (Spira)");

  const named = [...new Set([...g.raw.matchAll(TOOL_PREFIX)].map((m) => m[1]))];
  const unknown = named.filter((t) => !schemas.has(t));
  ok(unknown.length === 0, `${named.length} tools named, all exist${unknown.length ? " — unknown: " + unknown.join(", ") : ""}`);

  const pf = paramFindings(g, schemas, subkeys);
  ok(pf.found.length === 0, `${pf.checked} parameters named with tools, all in the tools' schemas${pf.found.length ? " — " + pf.found.map((x) => `${x.line}: \`${x.tool}\` ${x.what}`).join("; ") : ""}`);

  const api = runtimeApi().all;
  const used = [...new Set([...g.raw.matchAll(/\bgargona\.([a-zA-Z]+)/g)].map((m) => m[1]))];
  const badApi = used.filter((k) => !api.includes(k));
  ok(badApi.length === 0, `gargona.* names exist in the motion runtime${badApi.length ? " — unknown: " + badApi.join(", ") : ""}`);
}

section("Director and references guides: cloud generations, connections advice (МП0б), references in Быстрый");
const director = guides.find((g) => g.folder === "gargona-director");
if (director) {
  const cloud = director.raw.match(/\*\*Gargona Cloud \(`cloud_\*`\)[\s\S]*?(?=\n## )/)?.[0] ?? "";
  ok(/price before the start/i.test(cloud) && /cloud_models/.test(cloud) && /cloud_balance/.test(cloud), "director: the price of a cloud generation is named before the start (cloud_models, cloud_balance)");
  ok(/allowance/i.test(cloud) && /<cloud_allowance>/.test(cloud) && /«да» for that one generation/.test(cloud) && /never split a generation/.test(cloud), "director: spending stays within the creator's allowance; over it, a «да» for that one generation");
  ok(/After «Стоп»/.test(cloud) && /no retries/.test(cloud) && /wait for «Продолжить»/.test(cloud) && /Only the creator lifts their stop/.test(cloud), "director: after the creator's «Стоп» — no new generations or retries, wait (a refusal is the signal to wait)");
  const cloudSrc = fs.readFileSync(path.join(root, "src", "mcp", "cloud-tools.ts"), "utf8");
  const cloudNamed = [...new Set([...cloud.matchAll(/`(cloud_[a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1]))];
  const cloudUnknown = cloudNamed.filter((t) => !new RegExp(`"${t}"`).test(cloudSrc));
  ok(cloudNamed.length >= 4 && cloudUnknown.length === 0, `director: the cloud tools it names exist in src/mcp/cloud-tools.ts (${cloudNamed.join(", ")})${cloudUnknown.length ? " — unknown: " + cloudUnknown.join(", ") : ""}`);
  const conn = director.headings.find((h) => /^\d+\. Connections: when to advise and when not$/.test(h.heading));
  const connText = conn ? director.raw.split("\n").slice(conn.n).join("\n").split(/\n## /)[0] : "";
  const verdicts = ["not_needed", "use_connected", "use_cloud", "ask_line", "gap", "suggest", "blocked", "muted"];
  ok(!!conn && verdicts.every((v) => connText.includes(`\`${v}\``)), `director: section «Connections: when to advise and when not» (26 §5.1, МП0б) with every connectors_advise verdict${conn ? "" : " — missing"}`);
  ok(/connectors_advise/.test(connText) && /\*\*Advise when:\*\*/.test(connText) && /\*\*Do not advise when:\*\*/.test(connText) && /Быстрый/.test(connText) && /Авто/.test(connText) && /previz is approved/.test(connText), "director: when to advise and when not (26 §5.2–5.3), Быстрый and Авто included, 3D only after the previz");
}
const refsGuide = guides.find((g) => g.folder === "gargona-references");
if (refsGuide) {
  const fast = refsGuide.headings.find((h) => /^\d+\. References in Быстрый \(Fast\)$/.test(h.heading));
  const fastText = fast ? refsGuide.raw.split("\n").slice(fast.n).join("\n").split(/\n## /)[0] : "";
  ok(!!fast && /as in Про/.test(fastText) && /Never a download/.test(fastText) && /«why»/.test(fastText) && /differ by decisions/.test(fastText), "references: links in a Быстрый request are read as in Про (no download), and a reference shapes a draft's decisions");
}

section("Motion guide: runtime contract");
const motion = guides.find((g) => g.folder === "gargona-motion-design");
if (motion) {
  ok(/^# Motion design in Gargona$/m.test(motion.raw), "title kept (test/studio.mjs serves the guide by it)");
  const missingPlugins = facts.plugins.filter((p) => !motion.raw.includes(p));
  ok(facts.plugins.length > 0 && missingPlugins.length === 0, `all ${facts.plugins.length} preloaded GSAP plugins listed${missingPlugins.length ? " — missing: " + missingPlugins.join(", ") : ""}`);
  ok(facts.cdns.every((h) => motion.raw.includes(h)), `CDN hosts named: ${facts.cdns.join(", ")}`);
  const api = runtimeApi().core;
  const missingApi = api.filter((k) => !new RegExp(`gargona\\.${k}\\b`).test(motion.raw));
  ok(api.length >= 15 && missingApi.length === 0, `gargona API documented (${api.join(", ")})${missingApi.length ? " — missing: " + missingApi.join(", ") : ""}`);
  ok(/three\/addons/.test(motion.raw) && /lottie/.test(motion.raw) && /gargona-libs/.test(motion.raw), "three.js import map, lottie and the anime.js opt-in documented");
  ok(/gargona:\/\/asset\/<id>/.test(motion.raw), "assets by id (gargona://asset/<id>) documented");

  section("Motion guide: bundled fonts (read from the font packages the motion head serves)");
  const served = servedFonts(facts.packages);
  const families = [...served.keys()];
  ok([...served.values()].every((f) => f.families.length === 1), `each font package declares one family (${[...served.values()].map((f) => `${f.pkg} → ${f.families.join(" + ")}`).join(", ")})`);
  ok(facts.fonts.length === families.length && facts.fonts.every((f) => families.includes(f)), `MOTION_FONTS names exactly the families the packages declare${facts.fonts.filter((f) => !families.includes(f)).map((f) => ` — not served: ${f}`).join("")}${families.filter((f) => !facts.fonts.includes(f)).map((f) => ` — not in MOTION_FONTS: ${f}`).join("")}`);
  const table = tableRows(motion, "Bundled font");
  ok(!!table, "table of bundled fonts present (header starts with \"Bundled font\")");
  if (table) {
    const col = (re) => table.header.findIndex((h) => re.test(h));
    const ci = { weights: col(/^Weights/), italic: col(/^Real italic/), ru: col(/^Russian/), uzl: col(/^Uzbek Latin/), uzc: col(/^Uzbek Cyrillic/) };
    ok(Object.values(ci).every((i) => i > 0), `columns: ${table.header.join(" | ")}`);
    const fam = (cell) => cell.replace(/[`*]/g, "").trim();
    const listed = table.rows.map((r) => fam(r[0]));
    ok(listed.length === families.length && families.every((f) => listed.includes(f)), `every font the motion head serves is in the table (${families.length})`);
    ok(listed[0] !== "Inter Variable", `Inter is not first (first: ${listed[0]})`);
    const yes = (cell) => /^yes\b/i.test(cell || "");
    for (const row of table.rows) {
      const f = served.get(fam(row[0]));
      if (!f) {
        ok(false, `${fam(row[0])} is not served by the motion head`);
        continue;
      }
      const want = { weights: f.weights, italic: f.italic, ru: f.cov.russian.ok, uzl: f.cov.uzLatin.ok, uzc: f.cov.uzCyrillic.ok };
      const got = { weights: (row[ci.weights] || "").replace(/-/g, "–"), italic: yes(row[ci.italic]), ru: yes(row[ci.ru]), uzl: yes(row[ci.uzl]), uzc: yes(row[ci.uzc]) };
      const diff = Object.keys(want).filter((k) => want[k] !== got[k]);
      const miss = ["russian", "uzLatin", "uzCyrillic"].filter((k) => !f.cov[k].ok).map((k) => `${k} lacks ${f.cov[k].missing}`).join("; ");
      ok(diff.length === 0, `${fam(row[0])}: weights ${f.weights}, italic ${f.italic ? "yes" : "no"}${miss ? ` (${miss})` : ", full coverage"}${diff.length ? ` — table differs in ${diff.join(", ")}` : ""}`);
      ok(f.license === "OFL-1.1", `${fam(row[0])} licence (${f.pkg}/LICENSE) is SIL OFL 1.1${f.license === "OFL-1.1" ? "" : `: ${f.license}`}`);
    }
  }
}

section("References guide: variant C");
const refs = guides.find((g) => g.folder === "gargona-references");
if (refs) {
  ok(/link_marker_add/.test(refs.raw) && /YouTube Studio/.test(refs.raw), "link markers and the creator's own videos via YouTube Studio");
  ok(/never suggest (?:programs|tools)[^\n]*download/i.test(refs.raw) && /never ask the creator to (?:get|obtain|fetch)/i.test(refs.raw), "no downloaders, no workarounds, never ask for a file of someone else's video");
}

section("Self-test: the rules catch the v1 defaults (docs/bench/guides-v1)");
const v1 = path.join(root, "docs/bench/guides-v1");
if (fs.existsSync(v1)) {
  const hits = new Set();
  let numbers = 0;
  let params = 0;
  for (const n of fs.readdirSync(v1)) {
    const f = path.join(v1, n, "SKILL.md");
    if (!fs.existsSync(f)) continue;
    const g = parseGuide(f);
    for (const x of contentFindings(g)) x.rule === "craft-number" ? numbers++ : hits.add(x.rule);
    params += paramFindings(g, schemas, subkeys).found.length;
    const blob = gitShow("4930bed", `skills/${n}/SKILL.md`);
    if (blob) ok(blob.equals(fs.readFileSync(f)), `guides-v1/${n} is byte for byte skills/${n} at 4930bed`);
    else console.log(`(git or commit 4930bed not available: guides-v1/${n} not compared)`);
  }
  const expected = ["M1-entrances", "M4-glass-panel", "M11-fake-blur", "V5-orbit", "M5-inter-first", "T10-punch-ins", "T1-cadence", "T6-literal-broll", "V5-kenburns-alternate", "N2-captions-default", "M5-titles-templates", "Z3-whoosh", "Z3-hit", "templates-default", "C-downloader", "C-cookies", "C-deep-watch", "C-watch-page"];
  const missed = expected.filter((r) => !hits.has(r));
  ok(missed.length === 0, `every default of 17 §7 found in v1 (${expected.length} rules)${missed.length ? " — missed: " + missed.join(", ") : ""}`);
  ok(numbers >= 20, `v1 has hidden presets in prose (${numbers} craft numbers flagged)`);
  ok(params >= 1, `v1 names parameters the tools no longer have (${params} flagged)`);
} else console.log("(docs/bench/guides-v1 not found: skipped)");

section("Self-test: rules on known-bad and known-good lines");
{
  const probe = (lines) => parseGuideText(["---", "name: probe", "description: probe guide for the lint self-test", "---", "# Probe", ...lines].join("\n"), "probe", "probe");
  const bad = probe([
    "- `telegram_channel media: \"import\"` keeps the files.",
    "- `youtube_watch` with `depth: \"deep\"` for frames.",
    "- `captions_generate` with `params` (`font`, `colour`).",
    "- `storyboard_assemble` with `kenBurnz: false`.",
    "- `timeline_set_track` `duck=maybe`.",
    "- Timing: entrances of display text 0.4–0.9 s.",
    "- Transform at least 3 of these 6 surfaces; keep the top 3; three to five phrasings; a title ≤ 60 characters.",
    "- Save it as a recipe.",
  ]);
  const pf = paramFindings(bad, schemas, subkeys).found;
  const want = [["telegram_channel", /media/], ["youtube_watch", /depth/], ["captions_generate", /colour/], ["storyboard_assemble", /kenBurnz/], ["timeline_set_track", /duck/]];
  const missed = want.filter(([t, re]) => !pf.some((x) => x.tool === t && re.test(x.what)));
  ok(missed.length === 0, `wrong parameters and values are caught (${pf.length} findings)${missed.length ? " — missed: " + missed.map((x) => x[0]).join(", ") : ""}`);
  const cf = contentFindings(bad);
  ok(cf.some((x) => x.rule === "M1-entrance-range"), "the 0.4–0.9 s entrance range is caught however it is phrased");
  ok(cf.filter((x) => x.rule === "craft-number" && x.line === 12).length === 1, "counts in prose are caught (at least N, N of these M, top N, ≤ N)");
  ok(cf.some((x) => x.rule === "old-workflow-name"), "an old workflow word in prose is caught");
  const good = probe([
    "- `montage_beat_sync` with `beatsPerCut`, `musicIn` and `duration`; `gargona_guide director`; `tools_ffmpeg` with `ebur128` or `astats`.",
    "- `timeline_transcript words=true`, `motion_look` with `over: \"checker\"`, `captions_generate` with `style: \"motion\"` and `params` (`font`, `strokeColor`).",
    "- Old words: «рецепт», `graph_save_recipe`.",
  ]);
  const gp = paramFindings(good, schemas, subkeys);
  ok(gp.found.length === 0 && gp.checked >= 8, `correct parameters pass (${gp.checked} checked)${gp.found.length ? " — " + gp.found.map((x) => `\`${x.tool}\` ${x.what}`).join("; ") : ""}`);
  // the craft judge's tool (src/craft/signals/tool.ts) is checked like the MCP tools
  const craftBad = paramFindings(probe(["- `craft_review` with `target: everything` and `strict: true`."]), schemas, subkeys).found;
  const craftGood = paramFindings(probe(["- `craft_review` with `target: timeline`, then `mode: full`."]), schemas, subkeys);
  ok(schemas.has("craft_review") && craftBad.some((x) => /target/.test(x.what)) && craftBad.some((x) => /strict/.test(x.what)) && craftGood.found.length === 0 && craftGood.checked >= 2, `craft_review: its parameters and enum values are checked (${craftBad.length} findings on the bad line)`);
  ok(contentFindings(good).length === 0, "quoted old words and code identifiers are not flagged");
  const badYaml = parseFrontmatter("name: probe\ndescription: Use it: for anything");
  ok(!!badYaml.error, `a YAML error in the frontmatter is caught (${badYaml.parser}: ${badYaml.error || "none"})`);
}

section("Self-test: glyph coverage reader");
{
  const fonts = servedFonts(["@fontsource-variable/inter", "@fontsource/bebas-neue"]);
  const inter = fonts.get("Inter Variable");
  ok(inter && inter.cov.russian.ok && inter.cov.uzLatin.ok && inter.cov.uzCyrillic.ok, "Inter covers Russian, ʻ ʼ and Ў Қ Ғ Ҳ (known full coverage)");
  const bebas = fonts.get("Bebas Neue");
  ok(bebas && !bebas.cov.russian.ok && bebas.cov.russian.missing.length >= 60, "Bebas Neue has no Cyrillic (known Latin-only)");
}

const fontDir = opt("--fonts");
if (fontDir) {
  section(`Glyph coverage of ${fontDir}`);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(woff2|ttf|otf)$/i.test(e.name) ? [path.join(d, e.name)] : []));
  const byDir = new Map();
  for (const f of walk(path.resolve(fontDir))) {
    let set;
    try {
      set = fontFileSet([f]);
    } catch (e) {
      console.log(`  ${path.relative(fontDir, f)}: ${e.message}`);
      continue;
    }
    const c = coverage(set);
    console.log(`  ${path.relative(fontDir, f)}: ${Object.entries(c).map(([k, v]) => `${k} ${v.ok ? "yes" : "no (" + v.missing + ")"}`).join(", ")}`);
    const key = path.dirname(f);
    if (!byDir.has(key)) byDir.set(key, new Set());
    for (const cp of set) byDir.get(key).add(cp);
  }
  for (const [d, set] of byDir) {
    const c = coverage(set);
    console.log(`  ${path.relative(fontDir, d) || "."} (all files together): ${Object.entries(c).map(([k, v]) => `${k} ${v.ok ? "yes" : "no (" + v.missing + ")"}`).join(", ")}`);
  }
}

console.log(fails ? `\n${fails} check(s) failed` : "\nall guide checks passed");
process.exit(fails ? 1 : 0);
