import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EDITOR_TOOLS } from "./helpers.ts";
import { MAX_SCHEMA_DEPTH, schemaProblem, SCHEMA_LIMITS, validate } from "../src/schema.ts";

/** The review's schema (sprint 2): anyOf of 40 enums of 1000 values each, plus `{}`. ~380 KB. */
const ATTACK = {
  type: "object",
  properties: { items: { type: "array", items: { anyOf: [...Array.from({ length: 40 }, (_, n) => ({ enum: Array.from({ length: 1000 }, (_, i) => `v${n}_${i}`) })), {}] } } },
};

/** anyOf nested `levels` deep, 9 options failing only after walking the whole subtree and 1 that fits: 10^levels walks unbounded. */
function nestedUnion(levels: number): { schema: unknown; value: unknown } {
  let schema: unknown = { type: "string" };
  let value: unknown = "s";
  for (let i = 0; i < levels; i++) {
    const inner = schema;
    schema = { anyOf: [...Array.from({ length: 9 }, () => ({ type: "object", properties: { x: inner, y: { type: "number" } } })), { type: "object", properties: { x: inner } }] };
    value = { x: value, y: "s" };
  }
  return { schema, value };
}

const ms = (fn: () => void) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};

describe("tool input check (schema.ts)", () => {
  it("still finds what a truncated input produces: missing, wrong type, out of range, unknown fields, no allowed shape", () => {
    const s = {
      type: "object",
      properties: {
        content: { type: "string" },
        n: { type: "integer", minimum: 1 },
        mode: { enum: ["a", "b"] },
        items: { type: "array", items: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
      },
      required: ["content"],
      additionalProperties: false,
    };
    assert.deepEqual(validate(s, { content: "x", n: 2, mode: "a", items: [{ id: "c1" }] }), []);
    assert.deepEqual(validate(s, { n: 0, mode: "c", items: [{}], extra: 1 }), ["input.content: required", "input.n: must be >= 1", 'input.mode: must be one of "a", "b"', "input.items[0].id: required", "input.extra: unknown field"]);
    assert.deepEqual(validate(s, { content: 5 }), ["input.content: expected string, got integer"]);
    assert.equal(validate(s, { n: 0, mode: "c", items: [{}, {}, {}, {}, {}, {}, {}], extra: 1 }, "input", 3).length, 3, "at most `limit` problems");
    const u = { anyOf: [{ type: "string" }, { type: "object", properties: { a: { type: "number" } }, required: ["a"] }] };
    assert.deepEqual(validate(u, "s"), []);
    assert.deepEqual(validate(u, { a: 1 }), []);
    assert.deepEqual(validate(u, { b: 1 }), ["input: does not match any allowed shape"]);
    assert.deepEqual(validate({ type: "object", properties: {}, required: ["constructor"] }, {}), ["input.constructor: required"], "inherited names are not fields");
  });

  it("an enum's message lists a few values, not all of them", () => {
    const [msg] = validate({ enum: Array.from({ length: 200 }, (_, i) => `value_${i}`) }, "nope");
    assert.match(msg, /^input: must be one of "value_0", "value_1", .*, … \(200 in all\)$/);
    assert.ok(msg.length < 400);
  });

  it("a large real input against a sane schema is still checked to the end", () => {
    const s = { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { mediaId: { type: "string" }, track: { type: "integer" }, kind: { enum: ["video", "audio", "image", "text"] } }, required: ["mediaId"] } } } };
    const items = Array.from({ length: 2000 }, (_, i) => ({ mediaId: `m${i}`, track: 1, kind: "video" }));
    delete (items[1999] as Partial<(typeof items)[number]>).mediaId;
    assert.deepEqual(validate(s, { items }), ["input.items[1999].mediaId: required"]);
  });

  it("the review's attacks finish in milliseconds: no messages built for anyOf options, depth and work bounded", () => {
    // Before: 7.5 s and 5.2 s of a blocked event loop (measured 18.10.2026 on this machine).
    const input = { items: Array.from({ length: 2000 }, () => null) };
    assert.ok(ms(() => assert.deepEqual(validate(ATTACK, input), [])) < 500, "the 40 x 1000 enum union");
    const { schema, value } = nestedUnion(7);
    assert.ok(ms(() => validate(schema as Record<string, unknown>, value)) < 500, "nested unions");
    // Depth is shared with the options of a union (it used to restart there): a union nested past the
    // limit is simply not checked further.
    const deep = nestedUnion(MAX_SCHEMA_DEPTH + 4);
    assert.ok(ms(() => validate(deep.schema as Record<string, unknown>, deep.value)) < 500);
  });
});

describe("schemaProblem: which tool schemas the relay accepts from the editor", () => {
  it("Gargona's own shapes pass", () => {
    for (const t of EDITOR_TOOLS) assert.equal(schemaProblem(t.inputSchema), null, t.name);
    const clips = { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { mediaId: { type: "string" }, style: { type: "object", additionalProperties: {} } }, required: ["mediaId"] } } }, additionalProperties: false, $schema: "http://json-schema.org/draft-07/schema#" };
    assert.equal(schemaProblem(clips), null);
  });

  it("too large, too deep, an oversized enum or union, or not an object: refused", () => {
    assert.match(schemaProblem(ATTACK)!, /larger than/);
    let deep: unknown = { type: "string" };
    for (let i = 0; i <= SCHEMA_LIMITS.maxDepth; i++) deep = { type: "object", properties: { x: deep } };
    assert.match(schemaProblem(deep)!, /schema levels/);
    assert.match(schemaProblem({ type: "object", properties: { e: { enum: Array.from({ length: SCHEMA_LIMITS.maxEnum + 1 }, (_, i) => i) } } })!, /enum/);
    assert.match(schemaProblem({ anyOf: Array.from({ length: SCHEMA_LIMITS.maxOptions + 1 }, () => ({ type: "string" })) })!, /anyOf/);
    let nested: unknown = 1;
    for (let i = 0; i <= SCHEMA_LIMITS.maxJsonDepth; i++) nested = [nested];
    assert.match(schemaProblem({ type: "object", default: nested })!, /nested deeper/);
    assert.equal(schemaProblem([]), "not an object");
    assert.equal(schemaProblem("x"), "not an object");
  });
});
