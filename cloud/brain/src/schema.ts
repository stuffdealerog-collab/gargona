// A small JSON Schema check for tool inputs, run before any tool executes.
//
// Tools are streamed with eager_input_streaming, so the API no longer validates their inputs and the
// SDK's tolerant parser can hand back a silently truncated object. This catches what that produces
// (missing required fields, wrong types, unknown keys where the schema forbids them); Gargona's MCP
// server validates the full zod schema again on its side. Only the JSON Schema subset the MCP server
// emits for zod shapes is understood; anything else passes through.
//
// On the gateway the schemas come from the creator's editor over the relay (relay.ts), so a modified
// client can send any schema: the relay drops the ones schemaProblem() refuses, and the check itself
// is bounded whatever it gets (options of anyOf / oneOf are probed without building messages and
// share the depth limit; every node and every enum value costs a step out of MAX_STEPS). A check that
// runs out of steps lets the input through: it is a safety net against truncated inputs, not a
// security boundary (the editor validates again), and it must never hold the gateway's event loop.
export type JsonSchema = Record<string, any>;

/** Nesting the check follows (deeper parts of a schema are not checked). */
export const MAX_SCHEMA_DEPTH = 16;
/** Work one validate() call may do: schema nodes visited plus enum values compared. */
export const MAX_STEPS = 100_000;

/**
 * What a tool schema from the editor may be. Gargona's own schemas (tools/list of the MCP server,
 * measured 18.10.2026: 103 tools) are at most 1.6 KB each, 6 levels deep, enums of 11 values, no
 * anyOf; these limits leave ample room for growth and refuse what only an attack needs.
 */
export const SCHEMA_LIMITS = {
  maxChars: 32 * 1024,
  maxDepth: MAX_SCHEMA_DEPTH,
  maxEnum: 256,
  maxOptions: 32,
  /** Any nesting at all (also inside `default` or `examples`). */
  maxJsonDepth: 64,
} as const;

const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
}

/** The allowed values for an error message: the first few, shortened. */
function enumList(values: unknown[]): string {
  const shown = values.slice(0, 12).map((e) => {
    const s = JSON.stringify(e) ?? String(e);
    return s.length > 40 ? s.slice(0, 39) + "…" : s;
  });
  return values.length > shown.length ? `${shown.join(", ")}, … (${values.length} in all)` : shown.join(", ");
}

/** Problems with `value` against `schema` (empty when it fits), at most `limit` of them. */
export function validate(schema: JsonSchema | undefined, value: unknown, where = "input", limit = 8): string[] {
  const errors: string[] = [];
  let steps = 0;
  /** False once the work budget is spent: the rest is not checked (passes). */
  const spend = (n = 1) => (steps += n) <= MAX_STEPS;

  /**
   * Does `v` fit `s`? With `out`, problems are written there (up to `limit`); without it (probing an
   * option of anyOf / oneOf) the first problem answers false and no message or path is built.
   */
  const check = (s: JsonSchema | undefined, v: unknown, at: string, depth: number, out: string[] | null): boolean => {
    if (!s || typeof s !== "object" || depth > MAX_SCHEMA_DEPTH || !spend()) return true;
    if (out && out.length >= limit) return false;
    const fail = (message: () => string): false => {
      if (out && out.length < limit) out.push(message());
      return false;
    };
    if (Array.isArray(s.anyOf) || Array.isArray(s.oneOf)) {
      const options: unknown[] = s.anyOf || s.oneOf;
      for (const o of options) if (check(o as JsonSchema, v, at, depth + 1, null)) return true;
      return steps > MAX_STEPS || fail(() => `${at}: does not match any allowed shape`);
    }
    if (s.type !== undefined) {
      const types: unknown[] = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => typeof t === "string" && matchesType(v, t))) return fail(() => `${at}: expected ${types.join(" or ")}, got ${typeOf(v)}`);
    }
    if (Array.isArray(s.enum)) {
      if (!spend(s.enum.length)) return true;
      if (!s.enum.some((e: unknown) => e === v)) return fail(() => `${at}: must be one of ${enumList(s.enum)}`);
    }
    let ok = true;
    /** Record a failed part; true while the check should go on (reporting and room for more). */
    const more = (fits: boolean): boolean => {
      if (!fits) ok = false;
      return fits || (!!out && out.length < limit);
    };
    if (typeof v === "number") {
      if (typeof s.minimum === "number" && v < s.minimum && !more(fail(() => `${at}: must be >= ${s.minimum}`))) return false;
      if (typeof s.maximum === "number" && v > s.maximum && !more(fail(() => `${at}: must be <= ${s.maximum}`))) return false;
    }
    if (Array.isArray(v)) {
      if (typeof s.minItems === "number" && v.length < s.minItems && !more(fail(() => `${at}: needs at least ${s.minItems} item(s)`))) return false;
      if (typeof s.maxItems === "number" && v.length > s.maxItems && !more(fail(() => `${at}: allows at most ${s.maxItems} item(s)`))) return false;
      if (s.items && typeof s.items === "object" && !Array.isArray(s.items)) {
        for (let i = 0; i < v.length; i++) if (!more(check(s.items, v[i], out ? `${at}[${i}]` : at, depth + 1, out))) return false;
      }
      return ok;
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const props: Record<string, JsonSchema> = s.properties && typeof s.properties === "object" ? s.properties : {};
      const required: unknown[] = Array.isArray(s.required) ? s.required : [];
      const entries = Object.entries(o);
      if (!spend(required.length + entries.length)) return ok;
      for (const r of required) {
        if (typeof r === "string" && (!Object.hasOwn(o, r) || o[r] === undefined) && !more(fail(() => `${at}.${r}: required`))) return false;
      }
      for (const [k, x] of entries) {
        const path = out ? `${at}.${k}` : at;
        if (Object.hasOwn(props, k)) {
          if (!more(check(props[k], x, path, depth + 1, out))) return false;
        } else if (s.additionalProperties === false) {
          if (!more(fail(() => `${path}: unknown field`))) return false;
        } else if (s.additionalProperties && typeof s.additionalProperties === "object") {
          if (!more(check(s.additionalProperties, x, path, depth + 1, out))) return false;
        }
      }
    }
    return ok;
  };

  check(schema, value, where, 0, errors);
  return errors.slice(0, limit);
}

/**
 * Why a tool's input schema from the editor is refused (too large, too deep, an enum or a union too
 * long), or null when it is fine. The relay drops such tools before they reach the harness.
 */
export function schemaProblem(schema: unknown): string | null {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return "not an object";
  let chars: number;
  try {
    chars = JSON.stringify(schema).length;
  } catch {
    return "not serializable";
  }
  if (chars > SCHEMA_LIMITS.maxChars) return `larger than ${SCHEMA_LIMITS.maxChars} characters`;
  // Any nesting, iteratively (no recursion on what the client sent).
  const stack: Array<[unknown, number]> = [[schema, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (!v || typeof v !== "object") continue;
    if (d > SCHEMA_LIMITS.maxJsonDepth) return `nested deeper than ${SCHEMA_LIMITS.maxJsonDepth} levels`;
    for (const x of Object.values(v)) if (x && typeof x === "object") stack.push([x, d + 1]);
  }
  // Schema nesting along the keywords the check follows, and the sizes of enums and unions.
  const walk = (s: unknown, depth: number): string | null => {
    if (!s || typeof s !== "object" || Array.isArray(s)) return null;
    if (depth > SCHEMA_LIMITS.maxDepth) return `nested deeper than ${SCHEMA_LIMITS.maxDepth} schema levels`;
    const o = s as JsonSchema;
    if (Array.isArray(o.enum) && o.enum.length > SCHEMA_LIMITS.maxEnum) return `an enum of more than ${SCHEMA_LIMITS.maxEnum} values`;
    const children: unknown[] = [];
    for (const k of ["anyOf", "oneOf", "allOf", "prefixItems"]) {
      if (!Array.isArray(o[k])) continue;
      if (o[k].length > SCHEMA_LIMITS.maxOptions) return `${k} of more than ${SCHEMA_LIMITS.maxOptions} options`;
      children.push(...o[k]);
    }
    for (const k of ["properties", "patternProperties", "$defs", "definitions"]) if (o[k] && typeof o[k] === "object") children.push(...Object.values(o[k]));
    for (const k of ["items", "additionalProperties", "not", "contains", "propertyNames", "if", "then", "else"]) {
      if (Array.isArray(o[k])) children.push(...o[k]);
      else if (o[k] && typeof o[k] === "object") children.push(o[k]);
    }
    for (const c of children) {
      const p = walk(c, depth + 1);
      if (p) return p;
    }
    return null;
  };
  return walk(schema, 0);
}
