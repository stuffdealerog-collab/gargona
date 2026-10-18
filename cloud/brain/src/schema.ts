// A small JSON Schema check for tool inputs, run before any tool executes.
//
// Tools are streamed with eager_input_streaming, so the API no longer validates their inputs and the
// SDK's tolerant parser can hand back a silently truncated object. This catches what that produces
// (missing required fields, wrong types, unknown keys where the schema forbids them); Gargona's MCP
// server validates the full zod schema again on its side. Only the JSON Schema subset the MCP server
// emits for zod shapes is understood; anything else passes through.
export type JsonSchema = Record<string, any>;

const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
}

/** Problems with `value` against `schema` (empty when it fits), at most `limit` of them. */
export function validate(schema: JsonSchema | undefined, value: unknown, where = "input", limit = 8): string[] {
  const errors: string[] = [];
  const walk = (s: JsonSchema | undefined, v: unknown, at: string, depth: number): void => {
    if (!s || typeof s !== "object" || errors.length >= limit || depth > 16) return;
    if (Array.isArray(s.anyOf) || Array.isArray(s.oneOf)) {
      const options: JsonSchema[] = s.anyOf || s.oneOf;
      if (!options.some((o) => validate(o, v, at, 1).length === 0)) errors.push(`${at}: does not match any allowed shape`);
      return;
    }
    if (s.type !== undefined) {
      const types: string[] = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => matchesType(v, t))) {
        errors.push(`${at}: expected ${types.join(" or ")}, got ${typeOf(v)}`);
        return;
      }
    }
    if (Array.isArray(s.enum) && !s.enum.some((e: unknown) => e === v)) {
      errors.push(`${at}: must be one of ${s.enum.map((e: unknown) => JSON.stringify(e)).join(", ")}`);
      return;
    }
    if (typeof v === "number") {
      if (typeof s.minimum === "number" && v < s.minimum) errors.push(`${at}: must be >= ${s.minimum}`);
      if (typeof s.maximum === "number" && v > s.maximum) errors.push(`${at}: must be <= ${s.maximum}`);
    }
    if (Array.isArray(v)) {
      if (typeof s.minItems === "number" && v.length < s.minItems) errors.push(`${at}: needs at least ${s.minItems} item(s)`);
      if (typeof s.maxItems === "number" && v.length > s.maxItems) errors.push(`${at}: allows at most ${s.maxItems} item(s)`);
      if (s.items && typeof s.items === "object") v.forEach((x, i) => walk(s.items, x, `${at}[${i}]`, depth + 1));
      return;
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const props: Record<string, JsonSchema> = s.properties && typeof s.properties === "object" ? s.properties : {};
      for (const r of Array.isArray(s.required) ? s.required : []) if (!(r in o) || o[r] === undefined) errors.push(`${at}.${r}: required`);
      for (const [k, x] of Object.entries(o)) {
        if (props[k]) walk(props[k], x, `${at}.${k}`, depth + 1);
        else if (s.additionalProperties === false) errors.push(`${at}.${k}: unknown field`);
        else if (s.additionalProperties && typeof s.additionalProperties === "object") walk(s.additionalProperties, x, `${at}.${k}`, depth + 1);
      }
    }
  };
  walk(schema, value, where, 0);
  return errors.slice(0, limit);
}
