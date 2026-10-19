// The check of a Спира file (gargona.graph/1): every refusal names the place — the Узел and the path
// inside the file (nodes[2].params.durationSec) — in the person's language. A Спира can come from Claude,
// a recording, Hub or a stranger's file, so it is untrusted: unknown fields are refused rather than
// ignored, sizes are bounded, and what the executor cannot do yet (loops, bypass, sub-Спиры) is said
// plainly instead of half-run.
import crypto from "node:crypto";
import { lookupDef } from "./models";
import { LINE_UNSAFE, NODE_DEFS, UNSAFE_CHARS, nodeTypes, nodeVersions } from "./nodes";
import { expectText, issueText, runText, whereText, type SpiraLang } from "./texts";
import { GRAPH_SCHEMA, PORT_TYPES, type Graph, type GraphNode, type NodeDef, type ParamSpec, type PortSpec, type PortType, type Source, type SpiraCatalog } from "./types";

/** Узлы in one Спира (phase 1, without the canvas). */
export const MAX_NODES = 50;
/** Items one list may carry (note 15 §4.1: up to 20 on stage 1). */
export const MAX_ITEMS = 20;
/** The whole file (canonical JSON). */
export const MAX_GRAPH_BYTES = 256 * 1024;
/** A value written into the Спира for one input. */
const MAX_VALUE_BYTES = 16 * 1024;
const MAX_TEXT = 4000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** JSON with object keys sorted at every level (arrays keep their order; undefined keys left out). */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x)).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** SHA-256 (hex) of a Спира's canonical JSON: a resumed run checks it has not changed. */
export const graphDigest = (g: Graph): string => crypto.createHash("sha256").update(canonical(g)).digest("hex");

export interface GraphIssue {
  /** Path inside the file: nodes[2].params.durationSec. */
  path: string;
  /** The Узел's id (or its index when the id itself is bad). */
  node?: string;
  code: string;
  message: string;
}

export type GraphCheck = { ok: true; graph: Graph; order: string[] } | { ok: false; issues: GraphIssue[]; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whether an output fits an input: same type, media ↔ video/audio/image, any ↔ everything; subtypes only when both say one. */
export function fits(out: PortSpec | { type: PortType; sub?: string }, inp: PortSpec | { type: PortType; sub?: string }): boolean {
  if (out.type === "any" || inp.type === "any") return true;
  const media: PortType[] = ["video", "audio", "image", "media"];
  if (out.type === "media" || inp.type === "media") return media.includes(out.type) && media.includes(inp.type);
  if (out.type !== inp.type) return false;
  return !(inp.sub && out.sub && inp.sub !== out.sub);
}

const portLabel = (s: { type: PortType; sub?: string; list?: boolean }) => `${s.list ? "List<" : ""}${s.type}${s.sub ? `/${s.sub}` : ""}${s.list ? ">" : ""}`;

/** Params with their defaults (the executor's view of a Узел). */
export function paramsOf(def: NodeDef, node: GraphNode): Record<string, any> {
  const out: Record<string, any> = {};
  const given = isObj(node.params) ? node.params : {};
  for (const [k, spec] of Object.entries(def.params)) {
    if (given[k] !== undefined) out[k] = given[k];
    else if ("default" in spec && spec.default !== undefined) out[k] = spec.default;
  }
  return out;
}

/** A text the person may read: no invisible or control characters; `line`: one line. */
const charsBad = (s: string, line: boolean) => UNSAFE_CHARS.test(s) || (line && LINE_UNSAFE.test(s));

function checkParam(spec: ParamSpec, v: unknown): string | null {
  switch (spec.t) {
    case "string":
      if (typeof v !== "string" || v.length > spec.max || v.trim().length < (spec.min ?? 0) || (spec.pattern && !spec.pattern.test(v))) return "string";
      if (charsBad(v, !!spec.line)) return "chars";
      return null;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v) || v < spec.min || v > spec.max || (spec.integer && !Number.isInteger(v))) return spec.integer ? "integer" : "number";
      return spec.values?.length && !spec.values.includes(v) ? "values" : null;
    case "boolean":
      return typeof v === "boolean" ? null : "boolean";
    case "enum":
      return typeof v === "string" && spec.values.includes(v) ? null : "enum";
    case "strings":
      if (!(Array.isArray(v) && v.length <= spec.max && v.every((x) => typeof x === "string" && x.trim() && x.length <= spec.itemMax))) return "strings";
      return v.some((x) => charsBad(x, true)) ? "chars" : null;
    case "object": {
      if (!isObj(v)) return "object";
      let size = Infinity;
      try {
        size = Buffer.byteLength(canonical(v));
      } catch {
        return "object";
      }
      if (size > spec.maxBytes) return "object_size";
      // every text inside it, keys too: no invisible or control characters (line breaks are fine in a prompt)
      return deepCharsBad(v, 0) ? "chars" : null;
    }
  }
}

/** Some string inside a JSON value (a key or a value, at any depth up to 16) carries invisible or control characters. */
function deepCharsBad(v: unknown, depth: number): boolean {
  if (depth > 16) return true;
  if (typeof v === "string") return charsBad(v, false);
  if (Array.isArray(v)) return v.some((x) => deepCharsBad(x, depth + 1));
  if (isObj(v)) return Object.entries(v).some(([k, x]) => charsBad(k, true) || deepCharsBad(x, depth + 1));
  return false;
}

function expectFor(spec: ParamSpec, code: string, lang: SpiraLang): string {
  switch (spec.t) {
    case "string":
      return expectText("string", lang, { max: spec.max });
    case "number":
      if (code === "values") return expectText("enum", lang, { values: (spec.values ?? []).join(", ") });
      return expectText(code, lang, { min: spec.min, max: spec.max });
    case "object":
      return code === "object_size" ? expectText("object_size", lang, { kb: Math.round(spec.maxBytes / 1024) }) : expectText("object", lang);
    case "enum":
      return expectText("enum", lang, { values: spec.values.join(", ") });
    case "strings":
      return expectText("strings", lang, { max: spec.max });
    default:
      return expectText(code, lang);
  }
}

const GRAPH_KEYS = new Set(["schema", "id", "name", "version", "nodes", "recipe", "policy"]);
const LATER_GRAPH_KEYS = new Set(["subgraphs", "parent"]);
const NODE_KEYS = new Set(["id", "type", "version", "params", "inputs", "anchor", "origin", "ui"]);
const LATER_NODE_KEYS = new Set(["modifiers", "paramInputs", "where", "bypass", "mute", "body", "maxIter", "maxCredits", "until", "feedback"]);
const POLICY_KEYS = new Set(["budgetCredits", "weeklyCeilingCredits", "approvals", "publish", "thirdPartySpend"]);

/**
 * Check a Спира. ok: the same Спира (a clean copy) and the order its Узлы run in; otherwise every issue
 * with its path and a message in the person's language.
 */
export function validateGraph(input: unknown, o: { lang?: SpiraLang; catalog?: SpiraCatalog | null } = {}): GraphCheck {
  const lang = o.lang ?? "ru";
  const issues: GraphIssue[] = [];
  const nodeIdx = new Map<string, number>();
  const whereOf = (path: string, nodeIndex?: number) => {
    if (nodeIndex === undefined) return whereText("spira", lang, { path });
    const id = (input as any)?.nodes?.[nodeIndex]?.id;
    return typeof id === "string" && ID_RE.test(id) ? whereText("node", lang, { id, path }) : whereText("nodeAt", lang, { n: nodeIndex + 1, path });
  };
  const add = (path: string, code: string, vars: Record<string, unknown> = {}, nodeIndex?: number) => {
    const id = nodeIndex === undefined ? undefined : (input as any)?.nodes?.[nodeIndex]?.id;
    issues.push({ path, ...(nodeIndex !== undefined ? { node: typeof id === "string" && ID_RE.test(id) ? id : `#${nodeIndex + 1}` } : {}), code, message: issueText(code, lang, { ...vars, where: whereOf(path, nodeIndex) }) });
  };
  const done = (): GraphCheck => {
    const first = issues[0]?.message ?? "";
    return { ok: false, issues, message: runText("invalid", lang, { first, more: issues.length > 1 ? runText("more", lang, { n: issues.length - 1 }) : "" }) };
  };

  if (!isObj(input)) {
    issues.push({ path: "", code: "not_object", message: issueText("not_object", lang, {}) });
    return done();
  }
  let size = 0;
  try {
    size = Buffer.byteLength(canonical(input));
  } catch {
    size = Infinity;
  }
  if (size > MAX_GRAPH_BYTES) {
    add("", "too_big", { max: MAX_GRAPH_BYTES / 1024 });
    return done();
  }
  const g = input as Record<string, unknown>;
  if (g.schema !== GRAPH_SCHEMA) {
    add("schema", "schema");
    return done();
  }
  for (const k of Object.keys(g)) {
    if (LATER_GRAPH_KEYS.has(k)) add(k, "unsupported", { field: k });
    else if (!GRAPH_KEYS.has(k)) add(k, "unknown", { field: k });
  }
  if (typeof g.id !== "string" || !ID_RE.test(g.id)) add("id", "type", { field: "id", expect: expectText("id", lang) });
  if (typeof g.name !== "string" || !g.name.trim() || g.name.length > 120) add("name", "type", { field: "name", expect: expectText("string", lang, { max: 120 }) });
  // the name stands in the money question («Спира «…»: запустить узел за N кр.?»): nothing may reorder it
  else if (charsBad(g.name, true)) add("name", "chars", { field: "name" });
  if (typeof g.version !== "number" || !Number.isInteger(g.version) || g.version < 1 || g.version > 1e9) add("version", "type", { field: "version", expect: expectText("integer", lang, { min: 1, max: 1e9 }) });

  // policy
  if (g.policy !== undefined) {
    if (!isObj(g.policy)) add("policy", "type", { field: "policy", expect: expectText("object", lang) });
    else {
      const pol = g.policy;
      for (const k of Object.keys(pol)) if (!POLICY_KEYS.has(k)) add(`policy.${k}`, "unknown", { field: k });
      if (pol.budgetCredits !== undefined && !(typeof pol.budgetCredits === "number" && Number.isFinite(pol.budgetCredits) && pol.budgetCredits >= 0 && pol.budgetCredits <= 1e6)) add("policy.budgetCredits", "type", { field: "budgetCredits", expect: expectText("number", lang, { min: 0, max: 1e6 }) });
      // a weekly ceiling needs scheduled runs: a money limit in the file that did nothing would mislead
      if (pol.weeklyCeilingCredits !== undefined) add("policy.weeklyCeilingCredits", "unsupported", { field: "weeklyCeilingCredits" });
      if (pol.approvals !== undefined && pol.approvals !== "each-paid" && pol.approvals !== "over-budget") add("policy.approvals", "type", { field: "approvals", expect: expectText("enum", lang, { values: "each-paid, over-budget" }) });
      if (pol.publish !== undefined && !["drafts", "approve", "auto"].includes(pol.publish as string)) add("policy.publish", "type", { field: "publish", expect: expectText("enum", lang, { values: "drafts, approve, auto" }) });
      if (pol.thirdPartySpend !== undefined && !(isObj(pol.thirdPartySpend) && Object.values(pol.thirdPartySpend).every((x) => typeof x === "boolean"))) add("policy.thirdPartySpend", "type", { field: "thirdPartySpend", expect: expectText("object", lang) });
    }
  }

  // recipe fields
  const fields = new Map<string, PortType>();
  if (g.recipe !== undefined) {
    const rf = isObj(g.recipe) ? g.recipe.fields : undefined;
    if (!isObj(g.recipe) || !Array.isArray(rf)) add("recipe.fields", "type", { field: "recipe.fields", expect: expectText("list", lang) });
    else {
      for (const k of Object.keys(g.recipe)) if (k !== "fields") add(`recipe.${k}`, "unknown", { field: k });
      if (rf.length > 10) add("recipe.fields", "too_many", { max: 10, field: "fields" });
      rf.slice(0, 10).forEach((f0: unknown, i: number) => {
        const at = `recipe.fields[${i}]`;
        if (!isObj(f0)) return add(at, "type", { field: "field", expect: expectText("object", lang) });
        const f = f0 as any;
        for (const k of Object.keys(f)) if (!["field", "type", "label"].includes(k)) add(`${at}.${k}`, "unknown", { field: k });
        if (typeof f.field !== "string" || !ID_RE.test(f.field)) add(`${at}.field`, "type", { field: "field", expect: expectText("id", lang) });
        else if (fields.has(f.field)) add(`${at}.field`, "duplicate_id", { id: f.field });
        if (!PORT_TYPES.includes(f.type)) add(`${at}.type`, "type", { field: "type", expect: expectText("enum", lang, { values: PORT_TYPES.join(", ") }) });
        if (!isObj(f.label) || !["uz", "ru", "en"].every((l) => typeof f.label[l] === "string" && f.label[l].trim() && f.label[l].length <= 80) || Object.keys(f.label).some((l) => !["uz", "ru", "en"].includes(l))) add(`${at}.label`, "type", { field: "label", expect: expectText("object", lang) });
        else if (["uz", "ru", "en"].some((l) => charsBad(f.label[l], true))) add(`${at}.label`, "chars", { field: "label" });
        if (typeof f.field === "string" && ID_RE.test(f.field) && PORT_TYPES.includes(f.type)) fields.set(f.field, f.type);
      });
    }
  }

  // nodes: shape, ids, types, params
  const nodes = g.nodes;
  if (!Array.isArray(nodes) || !nodes.length) {
    add("nodes", "required", { field: "nodes" });
    return done();
  }
  if (nodes.length > MAX_NODES) {
    add("nodes", "too_many", { max: MAX_NODES, field: "nodes" });
    return done();
  }
  const defs: (NodeDef | undefined)[] = [];
  nodes.forEach((n: unknown, i: number) => {
    const at = `nodes[${i}]`;
    defs[i] = undefined;
    if (!isObj(n)) return add(at, "type", { field: "node", expect: expectText("object", lang) }, i);
    for (const k of Object.keys(n)) {
      if (LATER_NODE_KEYS.has(k)) add(`${at}.${k}`, "unsupported", { field: k }, i);
      else if (!NODE_KEYS.has(k)) add(`${at}.${k}`, "unknown", { field: k }, i);
    }
    if (typeof n.id !== "string" || !ID_RE.test(n.id)) add(`${at}.id`, "type", { field: "id", expect: expectText("id", lang) }, i);
    else if (nodeIdx.has(n.id)) add(`${at}.id`, "duplicate_id", { id: n.id }, i);
    else nodeIdx.set(n.id, i);
    // a built-in Узел, a model of the generation catalogue (gen:<model>) or fal.any of its endpoint
    const found = lookupDef(n, o.catalog);
    const typeShown = typeof n.type === "string" ? n.type.replace(new RegExp(UNSAFE_CHARS.source, "gu"), "?").slice(0, 60) : "?";
    if (found.issue === "unknown_type") {
      add(`${at}.type`, "unknown_type", { type: typeShown, types: [...nodeTypes(), "gen:<model>", "fal.any", "head.task"].join(", ") }, i);
      return;
    }
    if (found.issue === "version") {
      add(`${at}.version`, "version", { version: typeof n.version === "string" ? n.version.slice(0, 20) : "?", type: typeShown, versions: String(found.vars.versions ?? nodeVersions(typeShown).join(", ")) }, i);
      return;
    }
    // a model that left the catalogue: the Спира still saves, it never runs (refused here, before any reserve)
    if (found.issue === "model_unknown") {
      add(`${at}.type`, "model_unknown", { model: String(found.vars.model) }, i);
      return;
    }
    // fal.any outside the owner's local mode: its ports still check, the Спира does not run
    if (found.issue === "local_only") add(`${at}.type`, "local_only", {}, i);
    const def = found.def!;
    defs[i] = def;
    if (n.params !== undefined && !isObj(n.params)) add(`${at}.params`, "type", { field: "params", expect: expectText("object", lang) }, i);
    const params = isObj(n.params) ? n.params : {};
    for (const k of Object.keys(params)) if (!Object.hasOwn(def.params, k)) add(`${at}.params.${k}`, "unknown", { field: k }, i);
    for (const [k, spec] of Object.entries(def.params)) {
      const v = params[k];
      if (v === undefined) {
        if ("required" in spec && spec.required) add(`${at}.params.${k}`, "required", { field: k }, i);
        continue;
      }
      const bad = checkParam(spec, v);
      if (bad === "chars") add(`${at}.params.${k}`, "chars", { field: k }, i);
      else if (bad) add(`${at}.params.${k}`, "type", { field: k, expect: expectFor(spec, bad, lang) }, i);
    }
    if (n.inputs !== undefined && !isObj(n.inputs)) add(`${at}.inputs`, "type", { field: "inputs", expect: expectText("object", lang) }, i);
    if (n.origin !== undefined) {
      const og = n.origin as any;
      if (!isObj(og) || !["claude", "user", "recorded"].includes(String(og.by)) || (og.reason !== undefined && !(typeof og.reason === "string" && og.reason.length <= 300 && !charsBad(og.reason, false))) || (og.journalIds !== undefined && !(Array.isArray(og.journalIds) && og.journalIds.length <= 50 && og.journalIds.every((x: unknown) => typeof x === "string" && x.length <= 64))) || Object.keys(og).some((k) => !["by", "reason", "journalIds"].includes(k)))
        add(`${at}.origin`, "type", { field: "origin", expect: expectText("object", lang) }, i);
    }
    for (const k of ["anchor", "ui"]) if (n[k] !== undefined && !isObj(n[k])) add(`${at}.${k}`, "type", { field: k, expect: expectText("object", lang) }, i);
  });

  // inputs: ports, sources, types
  const edges: [number, number][] = [];
  nodes.forEach((n: any, i: number) => {
    const def = defs[i];
    if (!def || !isObj(n)) return;
    const at = `nodes[${i}]`;
    const ins = isObj(n.inputs) ? (n.inputs as Record<string, unknown>) : {};
    for (const [port, list] of Object.entries(ins)) {
      const spec = def.inputs.find((s) => s.name === port);
      const pAt = `${at}.inputs.${port}`;
      if (!spec) {
        add(pAt, "no_port", { type: def.type, port }, i);
        continue;
      }
      if (!Array.isArray(list)) {
        add(pAt, "type", { field: port, expect: expectText("list", lang) }, i);
        continue;
      }
      if (list.length > MAX_ITEMS) add(pAt, "too_many", { max: MAX_ITEMS, field: port }, i);
      if (list.length > 1 && !spec.multi && !spec.list) add(pAt, "one_source", { port }, i);
      list.slice(0, MAX_ITEMS).forEach((src: unknown, j: number) => checkSource(src as Source, spec, `${pAt}[${j}]`, i));
    }
    for (const spec of def.inputs) if (!spec.optional && !(Array.isArray(ins[spec.name]) && (ins[spec.name] as unknown[]).length)) add(`${at}.inputs.${spec.name}`, "missing_input", { port: spec.name }, i);
    def.check?.(n as unknown as GraphNode, (path, code, vars = {}) => add(`${at}.${path}`, code, typeof vars.expect === "string" ? { ...vars, expect: expectText(vars.expect, lang, vars) } : vars, i));
    // a Узел that may spend a third party's credits (a head) runs only with the Спира's tick for it (note 15 §15)
    const third = def.thirdPartyHead?.(n as unknown as GraphNode);
    if (third !== undefined) {
      const ticks = isObj(g.policy) && isObj(g.policy.thirdPartySpend) ? g.policy.thirdPartySpend : {};
      if (ticks[third] !== true) add(`${at}.params.head`, "head_spend", { head: third.replace(new RegExp(UNSAFE_CHARS.source, "gu"), "?").slice(0, 120) }, i);
    }
  });

  function checkSource(src: Source, spec: PortSpec, at: string, i: number) {
    if (!isObj(src)) return add(at, "source", {}, i);
    const keys = Object.keys(src);
    if ("node" in src) {
      if (keys.some((k) => k !== "node" && k !== "port") || typeof src.node !== "string" || typeof (src as any).port !== "string") return add(at, "source", {}, i);
      const j = nodeIdx.get(src.node);
      if (j === undefined) return add(`${at}.node`, "no_source_node", { id: src.node.slice(0, 64) }, i);
      if (j === i) return add(`${at}.node`, "self", {}, i);
      const from = defs[j];
      if (!from) return; // its own issue is already listed
      const out = from.outputs.find((s) => s.name === src.port);
      if (!out) return add(`${at}.port`, "no_output", { id: src.node, port: src.port.slice(0, 64) }, i);
      if (!fits(out, spec)) return add(at, "port_type", { from: `${src.node}.${out.name}`, ft: portLabel(out), port: spec.name, tt: portLabel(spec) }, i);
      edges.push([j, i]);
      return;
    }
    if ("value" in src) {
      if (keys.length !== 1) return add(at, "source", {}, i);
      if (!valueFits(src.value, spec)) return add(`${at}.value`, "value_type", { port: spec.name, tt: portLabel(spec) }, i);
      return;
    }
    if ("field" in src) {
      if (keys.length !== 1 || typeof src.field !== "string") return add(at, "source", {}, i);
      const t = fields.get(src.field);
      if (!t) return add(`${at}.field`, "no_field", { field: src.field.slice(0, 64) }, i);
      if (!fits({ type: t }, spec)) return add(at, "port_type", { from: src.field, ft: t, port: spec.name, tt: portLabel(spec) }, i);
      return;
    }
    if ("template" in src) return add(`${at}.template`, "unsupported", { field: "template" }, i);
    add(at, "source", {}, i);
  }

  if (issues.length) return done();

  // order: Kahn's algorithm in file order; what is left sits on a circle
  const indeg = nodes.map(() => 0);
  const next: number[][] = nodes.map(() => []);
  for (const [a, b] of edges) {
    if (next[a].includes(b)) continue;
    next[a].push(b);
    indeg[b]++;
  }
  const order: number[] = [];
  const ready = nodes.map((_: unknown, i: number) => i).filter((i: number) => indeg[i] === 0);
  while (ready.length) {
    ready.sort((a, b) => a - b);
    const i = ready.shift()!;
    order.push(i);
    for (const j of next[i]) if (--indeg[j] === 0) ready.push(j);
  }
  if (order.length < nodes.length) {
    const left = new Set(nodes.map((_: unknown, i: number) => i).filter((i: number) => !order.includes(i)));
    const start = Math.min(...left);
    const chain: number[] = [start];
    // walk inside the left-over part until a node repeats: that is the circle
    for (let cur = start; ; ) {
      const nxt = next[cur].find((j) => left.has(j));
      if (nxt === undefined) break;
      const seen = chain.indexOf(nxt);
      if (seen >= 0) {
        chain.push(nxt);
        chain.splice(0, seen);
        break;
      }
      chain.push(nxt);
      cur = nxt;
    }
    const first = chain[0];
    add(`nodes[${first}].inputs`, "cycle", { chain: chain.map((k) => (nodes[k] as any).id).join(" → ") }, first);
    return done();
  }
  const clean = JSON.parse(JSON.stringify(input)) as Graph;
  return { ok: true, graph: clean, order: order.map((i) => (nodes[i] as any).id as string) };
}

/** A value written into the Спира fits a text, data or any input (a list of them: one item each). */
function valueFits(v: unknown, spec: PortSpec): boolean {
  let bytes = 0;
  try {
    bytes = Buffer.byteLength(JSON.stringify(v) ?? "");
  } catch {
    return false;
  }
  if (bytes > MAX_VALUE_BYTES) return false;
  const one = (x: unknown) => (spec.type === "text" ? typeof x === "string" && x.length <= MAX_TEXT : spec.type === "data" || spec.type === "any" ? x !== undefined : false);
  if (Array.isArray(v)) return v.length > 0 && v.length <= MAX_ITEMS && v.every(one);
  return one(v);
}

/** Every Узел type the executor knows, with ports and params (for Claude's guide and the Спира window). */
export function nodeCatalog(lang: SpiraLang = "ru") {
  return NODE_DEFS.map((d) => ({ type: d.type, version: d.version, family: d.family, label: d.label[lang], inputs: d.inputs, outputs: d.outputs, params: Object.fromEntries(Object.entries(d.params).map(([k, s]) => [k, { ...s, ...("pattern" in s && s.pattern ? { pattern: s.pattern.source } : {}) }])), repeat: d.repeat, paid: d.paid, cached: d.cacheable }));
}
