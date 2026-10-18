import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { costOf, fallbackTargets, messageCost, priceOf, tokensOf, ZERO_TOKENS } from "../src/models.ts";
import { budgetUsd, configById, routeTask, taskBudgetTokens, taskCount, TASK_BUDGET_USD } from "../src/config.ts";
import { CostLedger, estimateTokens, IMAGE_TOKENS_MAX, imageTokens, MIN_OUTPUT_TOKENS, textTokens, worstCaseTerms, type RequestShape } from "../src/budget.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

describe("prices", () => {
  it("note 05 §4 example: a Sonnet 5.5 task of 100K new input, 1M cached and 10K output costs $0.50", () => {
    near(costOf("claude-sonnet-5-5", { ...ZERO_TOKENS, input: 100_000, cacheRead: 1_000_000, output: 10_000 }), 0.5);
  });

  it("Opus 5.5 reads cache at $0.20 (0.05x), writes at 1.25x / 2x", () => {
    near(costOf("claude-opus-5-5", { ...ZERO_TOKENS, cacheRead: 1_000_000 }), 0.2);
    near(costOf("claude-opus-5-5", { ...ZERO_TOKENS, cacheWrite5m: 1_000_000 }), 5);
    near(costOf("claude-opus-5-5", { ...ZERO_TOKENS, cacheWrite1h: 1_000_000 }), 8);
  });

  it("Haiku 5.5 switches to the long-prompt rate card above 100K prompt tokens", () => {
    near(costOf("claude-haiku-5-5", { ...ZERO_TOKENS, input: 100_000, output: 1_000_000 }), 0.01 + 0.5);
    near(costOf("claude-haiku-5-5", { ...ZERO_TOKENS, input: 60_000, cacheRead: 50_000, output: 1_000_000 }), 60_000 * 0.5e-6 + 50_000 * 0.05e-6 + 2.5);
  });

  it("dated aliases resolve to their row; unknown models are priced high and flagged", () => {
    assert.equal(priceOf("claude-sonnet-5-5-20261001").known, true);
    assert.equal(priceOf("claude-opus-5-5").price.output, 20);
    assert.equal(priceOf("claude-opus-5").price.output, 25, "claude-opus-5 is not confused with claude-opus-5-5");
    const unk = priceOf("claude-future-9");
    assert.equal(unk.known, false);
    assert.equal(unk.price.output, 25);
  });

  it("splits cache writes by TTL when the breakdown is present", () => {
    assert.deepEqual(tokensOf({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 10, cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 6 } }), { input: 1, output: 2, cacheRead: 3, cacheWrite5m: 4, cacheWrite1h: 6 });
    assert.equal(tokensOf({ cache_creation_input_tokens: 10 }).cacheWrite5m, 10);
  });

  it("sums usage.iterations (advisor calls at the advisor's rates) and reads thinking tokens", () => {
    const c = messageCost("claude-haiku-5-5", {
      model: "claude-haiku-5-5",
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation: null,
        fallback_credit: null,
        inference_geo: null,
        server_tool_use: null,
        service_tier: null,
        speed: null,
        output_tokens_details: { thinking_tokens: 77 },
        iterations: [
          { type: "message", model: null, input_tokens: 10_000, output_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_creation: null },
          { type: "advisor_message", model: "claude-opus-5-5", input_tokens: 10_000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, cache_creation: null } as any,
        ],
      },
    });
    near(c.usd, (10_000 * 0.1 + 1000 * 0.5) / 1e6 + (10_000 * 4 + 500 * 20) / 1e6);
    assert.deepEqual(c.parts.map((p) => p.model), ["claude-haiku-5-5", "claude-opus-5-5"]);
    assert.equal(c.thinkingTokens, 77);
    assert.equal(c.fallback, false);
  });
});

describe("routing and budget", () => {
  it("creative defaults to Sonnet 5.5 medium, routine to Haiku 5.5 low, explicit configs win", () => {
    assert.equal(routeTask({}).config.id, "sonnet-medium");
    assert.equal(routeTask({ kind: "routine" }).config.id, "haiku-low");
    assert.equal(routeTask({ config: "opus-low" }).config.model, "claude-opus-5-5");
    assert.equal(routeTask({}, { creative: "opus-medium" }).config.id, "opus-medium");
    assert.throws(() => routeTask({ config: "gpt" }), /Unknown brain config/);
  });

  it("$0.50 per task; Opus 5.5 is two tasks; Haiku has no fallbacks", () => {
    assert.equal(TASK_BUDGET_USD, 0.5);
    assert.equal(budgetUsd(configById("sonnet-low")), 0.5);
    assert.equal(budgetUsd(configById("opus-medium")), 1);
    assert.equal(budgetUsd(configById("sonnet-low"), 4), 2);
    assert.equal(configById("haiku-low").fallbacks, false);
    assert.equal(configById("opus-low").fallbacks, true);
    assert.equal(configById("haiku-advisor").advisor, "claude-opus-5-5");
  });

  it("task budget tokens follow the dollar budget, within the API minimum and a cap", () => {
    assert.equal(taskBudgetTokens(configById("sonnet-medium"), 0.5), 50_000);
    assert.equal(taskBudgetTokens(configById("opus-medium"), 1), 50_000);
    assert.equal(taskBudgetTokens(configById("haiku-low"), 0.5), 200_000);
    assert.equal(taskBudgetTokens(configById("sonnet-medium"), 0.05), 20_000);
  });

  it("«up to N tasks» is an integer from 1 to 10", () => {
    assert.equal(taskCount(undefined), 1);
    assert.equal(taskCount(10), 10);
    for (const bad of [0, 11, 1.5, Number.NaN, Infinity, -1]) assert.throws(() => budgetUsd(configById("sonnet-low"), bad), /maxTasks must be an integer/, String(bad));
  });

  it("the ledger clamps output to the remaining money and refuses below the minimum", () => {
    const shape = (prefixTokens: number, newTokens: number, cold = false): RequestShape => ({ models: ["claude-sonnet-5-5"], prompt: { prefixTokens, newTokens }, cold, ttl: "5m" });
    const l = new CostLedger(0.5);
    const full = l.affordableMaxTokens(shape(0, 10_000), 64_000);
    assert.ok(full > 40_000 && full < 45_500);
    near(l.worstCaseUsd(shape(0, 10_000), full), (10_000 * 2.5 + full * 10) * 1.1e-6);
    assert.ok(l.worstCaseUsd(shape(0, 10_000), full) <= 0.5);
    l.add(0.49);
    assert.equal(l.affordableMaxTokens(shape(0, 10_000), 64_000), 0);
    const l2 = new CostLedger(0.5);
    l2.add(0.44);
    const small = l2.affordableMaxTokens(shape(20_000, 1000), 64_000);
    assert.ok(small >= MIN_OUTPUT_TOKENS && small < 6000, `${small}`);
    assert.ok(l2.affordableMaxTokens(shape(20_000, 1000), 64_000, 0.01) < small, "a reserve leaves less");
  });
});

describe("worst case of one request", () => {
  const terms = (s: Partial<RequestShape>) => worstCaseTerms({ models: ["claude-sonnet-5-5"], prompt: { prefixTokens: 100_000, newTokens: 10_000 }, cold: false, ttl: "5m", ...s });

  it("a warm cache reads the prefix; a cold one writes the whole prompt (12.5x the read on Sonnet 5.5)", () => {
    near(terms({}).fixedUsd, (100_000 * 0.2 + 10_000 * 2.5) / 1e6);
    near(terms({ cold: true }).fixedUsd, (110_000 * 2.5) / 1e6);
    near(terms({}).perTokenUsd, 10 / 1e6);
  });

  it("the 1-hour TTL writes at 2x input", () => {
    near(terms({ ttl: "1h" }).fixedUsd, (100_000 * 0.2 + 10_000 * 4) / 1e6);
    near(terms({ ttl: "1h", cold: true }).fixedUsd, (110_000 * 4) / 1e6);
  });

  it("a sticky fallback model is priced when it is dearer", () => {
    const t = worstCaseTerms({ models: ["claude-opus-5-5", "claude-opus-5"], prompt: { prefixTokens: 0, newTokens: 10_000 }, cold: true, ttl: "5m" });
    near(t.fixedUsd, (10_000 * 6.25) / 1e6);
    near(t.perTokenUsd, 25 / 1e6);
  });

  it("server-side fallbacks add a rescue on the dearest target, cold, at its output rate", () => {
    assert.deepEqual(fallbackTargets("claude-opus-5-5"), ["claude-opus-5", "claude-opus-4-8"]);
    const t = worstCaseTerms({ models: ["claude-opus-5-5"], prompt: { prefixTokens: 100_000, newTokens: 10_000 }, cold: false, ttl: "5m", fallbackModels: fallbackTargets("claude-opus-5-5") });
    near(t.fixedUsd, (100_000 * 0.2 + 10_000 * 5 + 110_000 * 6.25) / 1e6);
    near(t.perTokenUsd, (20 + 25) / 1e6);
    assert.equal(priceOf(fallbackTargets("claude-mystery-9")[0]).known, false, "an unlisted model's rescue is priced like the dearest row");
  });

  it("each advisor consultation re-reads the transcript on the advisor model and the executor resumes", () => {
    const base = { models: ["claude-haiku-5-5"], prompt: { prefixTokens: 0, newTokens: 20_000 }, cold: true, ttl: "5m" as const };
    const plain = worstCaseTerms(base);
    const adv = worstCaseTerms({ ...base, advisor: { model: "claude-opus-5-5", maxUses: 2, maxTokens: 2048, warmPrefixTokens: 0 } });
    // Per use: (20K + 2 x 2048) written on Opus at $5 + 2048 out at $20, plus the executor re-reading 20K + advice.
    near(adv.fixedUsd - plain.fixedUsd, (2 * ((20_000 + 4096) * 5 + 2048 * 20) + 2 * (20_000 + 4096) * 0.125) / 1e6);
    near(adv.perTokenUsd - plain.perTokenUsd, (2 * 5 + 2 * (0.125 + 0.5)) / 1e6);
    const warm = worstCaseTerms({ ...base, advisor: { model: "claude-opus-5-5", maxUses: 2, maxTokens: 2048, warmPrefixTokens: 15_000 } });
    assert.ok(warm.fixedUsd < adv.fixedUsd, "what the advisor's cache still holds is read, not written");
  });

  it("Haiku 5.5's long-prompt card applies once the prompt (with the margin) passes 100K", () => {
    const h = (n: number) => worstCaseTerms({ models: ["claude-haiku-5-5"], prompt: { prefixTokens: 0, newTokens: n }, cold: true, ttl: "5m" }).perTokenUsd;
    near(h(80_000), 0.5 / 1e6);
    near(h(95_000), 2.5 / 1e6);
  });
});

describe("token estimates", () => {
  it("ASCII by length, Cyrillic and Uzbek denser, CJK about one token per character", () => {
    assert.equal(estimateTokens("x".repeat(300)), 100);
    assert.equal(estimateTokens("ж".repeat(300)), 200);
    assert.equal(estimateTokens("oʻzbek".repeat(10)), Math.ceil((50 / 3 + 10 / 1.5)));
    assert.equal(estimateTokens("字".repeat(100)), 100);
    assert.ok(textTokens("Привет, мир") > textTokens("Hello, world"));
  });

  it("images by their pixel size (about w*h/750), never above the largest billed size", () => {
    const png = (w: number, h: number) => {
      const b = Buffer.alloc(33);
      b.writeUInt32BE(0x89504e47, 0);
      b.writeUInt32BE(0x0d0a1a0a, 4);
      b.writeUInt32BE(13, 8);
      b.write("IHDR", 12, "latin1");
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b.toString("base64");
    };
    const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0]).toString("base64");
    assert.equal(imageTokens(png(960, 540)), Math.ceil((960 * 540) / 750));
    assert.equal(imageTokens(jpeg(1280, 720)), Math.ceil((1280 * 720) / 750));
    assert.equal(imageTokens(png(3840, 2160)), IMAGE_TOKENS_MAX);
    assert.equal(imageTokens("not-an-image"), IMAGE_TOKENS_MAX);
    assert.equal(estimateTokens([{ type: "image", source: { type: "base64", data: png(960, 540) } }]), Math.ceil((960 * 540) / 750));
  });
});
