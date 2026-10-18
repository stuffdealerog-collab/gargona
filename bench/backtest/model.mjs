// The format labeller of the trends backtest (E12.8) and the money around it.
//
// The backtest needs one thing from Claude: which FORMAT each video is (a repeatable device of presentation,
// structure, packaging, sound or look, not the topic; note 16 §2, §6.5). The fake labeller reads the planted
// format of synthetic data and costs nothing. The live labeller sends batches of titles to the Messages API
// through the cloud brain's client (cloud/brain/src/client.ts) and is fenced three times:
//   1. the CLI refuses a live run unless the OWNER has set GARGONA_BACKTEST_APPROVED=<USD> (at most $20, the
//      line of note 16 §10.1 and plan 18 §9.1) after his «да» with the amount — agents never set it;
//   2. the cost estimate of the datasets must fit the approved amount;
//   3. a spend meter stops before any call whose worst case would cross the approved amount.
// Prices come from cloud/brain/src/models.ts (one table for the whole repository).
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MODELS, PRICES_AS_OF, messageCost, priceOf, ratesFor } from "../../cloud/brain/src/models.ts";
import { repoRoot } from "../lib/profiles.mjs";
import { rng } from "../lib/stats.mjs";

export const CAP_USD = 20;
export const APPROVAL_ENV = "GARGONA_BACKTEST_APPROVED";
export const MODEL_ALIASES = { haiku: MODELS.haiku, sonnet: MODELS.sonnet, opus: MODELS.opus };
export const BATCH = 150;
// Token budget of one labelling call (estimates; a Cyrillic or Uzbek title tokenizes at ≈ 2.5 characters per token).
const SYSTEM_TOKENS = 450;
const CATALOGUE_TOKENS = 1200;
const PER_TITLE = 8;
const OUT_PER_TITLE = 12;
const OUT_PER_CALL = 40;
const MARGIN = 1.1;
export const tokensOfText = (s) => Math.ceil(String(s ?? "").length / 2.5);
const cents = (x) => Math.ceil(x * 100) / 100;

/** What labelling these niches would cost: `niches` are datasets or {videos: count, titleChars: average}. */
export function estimateCost(niches, { model = "haiku", batch = BATCH } = {}) {
  const id = MODEL_ALIASES[model] || model;
  let calls = 0;
  let input = 0;
  let output = 0;
  for (const d of niches) {
    const n = Array.isArray(d.videos) ? d.videos.length : d.videos;
    const titles = Array.isArray(d.videos) ? d.videos.reduce((a, v) => a + tokensOfText(v.title), 0) : n * Math.ceil((d.titleChars ?? 70) / 2.5);
    const c = Math.ceil(n / batch);
    calls += c;
    input += c * (SYSTEM_TOKENS + CATALOGUE_TOKENS) + titles + n * PER_TITLE;
    output += n * OUT_PER_TITLE + c * OUT_PER_CALL;
  }
  const r = ratesFor(id, calls ? input / calls : 0);
  const usd = cents(((input * r.input + output * r.output) / 1e6) * MARGIN);
  return { model: id, pricesAsOf: PRICES_AS_OF, knownPrice: priceOf(id).known, calls, inputTokens: input, outputTokens: output, usd, capUsd: CAP_USD, withinCap: usd <= CAP_USD };
}

/** The scale of note 16 §11.1: two niches × 250 channels × 12 months, ≈ 2 videos a week per channel. */
export function realScaleEstimates() {
  const niches = [
    { videos: 250 * 104, titleChars: 70 },
    { videos: 250 * 104, titleChars: 70 },
  ];
  return Object.keys(MODEL_ALIASES).map((m) => estimateCost(niches, { model: m }));
}

/** The owner's approval from the environment: an amount in USD, at most CAP_USD. Never set by agents. */
export function parseApproval(env = process.env) {
  const raw = env[APPROVAL_ENV];
  if (raw === undefined || String(raw).trim() === "") return { ok: false, reason: `${APPROVAL_ENV} не задана: её ставит только владелец — на сумму в долларах, которую он одобрил своим «да» (не больше $${CAP_USD})` };
  const s = String(raw).trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) || !(Number(s) > 0)) return { ok: false, reason: `${APPROVAL_ENV}="${s.slice(0, 20)}" — не сумма в долларах (например, 15 или 7.50)` };
  const usd = Number(s);
  if (usd > CAP_USD) return { ok: false, reason: `одобрено $${usd} — больше потолка бэктеста $${CAP_USD} (16 §10.1)` };
  return { ok: true, usd };
}

/** Everything a live run needs; the reasons it is refused otherwise. The API key is checked, never printed. */
export function liveGate({ datasets, estimate, env = process.env }) {
  const reasons = [];
  const approval = parseApproval(env);
  if (!approval.ok) reasons.push(approval.reason);
  else if (estimate.usd > approval.usd) reasons.push(`оценка $${estimate.usd} больше одобренных $${approval.usd}: меньше роликов, модель дешевле или новая сумма от владельца`);
  if (!estimate.knownPrice) reasons.push(`нет цены ${estimate.model} в cloud/brain/src/models.ts`);
  if (!estimate.withinCap) reasons.push(`оценка $${estimate.usd} больше потолка $${CAP_USD}`);
  if (!env.ANTHROPIC_API_KEY) reasons.push("ANTHROPIC_API_KEY не задан в этой оболочке");
  const synthetic = datasets.filter((d) => d.source === "synthetic").map((d) => d.niche.id);
  if (synthetic.length) reasons.push(`синтетические данные (${synthetic.join(", ")}) живьём не размечаются: нужны данные, собранные через YouTube Data API`);
  return { ok: !reasons.length, reasons, approvedUsd: approval.ok ? approval.usd : null };
}

export class BudgetStop extends Error {
  constructor(message) {
    super(message);
    this.code = "BUDGET_STOP";
  }
}

/** Counts real spend and refuses a call whose worst case would cross the limit. */
export class SpendMeter {
  constructor(limitUsd) {
    this.limit = limitUsd;
    this.spent = 0;
    this.calls = 0;
  }
  check(worstUsd) {
    if (this.spent + worstUsd > this.limit) throw new BudgetStop(`стоп перед вызовом ${this.calls + 1}: потрачено $${this.spent.toFixed(4)}, следующий вызов может стоить до $${worstUsd.toFixed(4)}, одобрено $${this.limit}`);
  }
  add(usd) {
    this.spent += usd;
    this.calls++;
  }
}

/** A heuristic label for a title without a planted format: the words before the number or the «·». */
export const titleFormat = (title) =>
  String(title || "")
    .toLowerCase()
    .split(/\s+[·|—-]\s+|\s+#?\d/)[0]
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "unlabelled";

/** The fake labeller: the planted format (or the title heuristic); `noise` mislabels that share of videos. */
export function fakeModel({ noise = 0, seed = "fake" } = {}) {
  return {
    name: "fake",
    live: false,
    async label(dataset) {
      const r = rng(`${seed}/${dataset.niche.id}`);
      const all = [...new Set(dataset.videos.map((v) => v.truthFormat || titleFormat(v.title)))].sort();
      const labels = new Map();
      for (const v of dataset.videos) {
        const f = v.truthFormat || titleFormat(v.title);
        labels.set(v.id, noise > 0 && r() < noise ? all[Math.floor(r() * all.length)] : f);
      }
      const est = estimateCost([dataset]);
      return { labels, usage: { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0, wouldCost: est.usd } };
    },
  };
}

const SYSTEM = [
  "You label YouTube videos of one niche by FORMAT. A format is a repeatable device another creator can copy: the presentation, the structure, the packaging (the title and thumbnail pattern), the sound or the visual style. It is not the topic: videos on different topics with the same device share a format, and one topic told in different ways does not.",
  "Reuse a label from the catalogue whenever it fits; otherwise make a new one of 2–4 lowercase English words joined by hyphens.",
  'Answer with JSON only: an array of {"i": <the number of the title>, "f": "<label>"}, one entry for every title.',
].join("\n");

export function userPrompt(niche, catalogue, chunk) {
  return [`Niche: ${niche.label || niche.id} (language: ${niche.lang || "?"})`, `Catalogue: ${catalogue.length ? catalogue.join(", ") : "(empty)"}`, "Titles:", ...chunk.map((v, i) => `${i}. [${v.type}] ${String(v.title).replace(/\s+/g, " ").slice(0, 200)}`)].join("\n");
}

/** Labels from a reply: entries with a known index and a well-formed label; the rest stay unlabelled. */
export function parseLabels(text, chunk) {
  const s = String(text || "");
  const a = s.indexOf("[");
  const b = s.lastIndexOf("]");
  if (a < 0 || b <= a) return new Map();
  let arr;
  try {
    arr = JSON.parse(s.slice(a, b + 1));
  } catch {
    return new Map();
  }
  const out = new Map();
  for (const e of Array.isArray(arr) ? arr : []) if (e && Number.isInteger(e.i) && e.i >= 0 && e.i < chunk.length && typeof e.f === "string" && /^[a-z0-9]+(-[a-z0-9]+){0,5}$/.test(e.f)) out.set(chunk[e.i].id, e.f);
  return out;
}

// Messages API framing around the system prompt and one user turn (role markers and the like): a generous allowance.
const FRAMING_TOKENS = 64;

/**
 * An upper bound on one call's cost, not an estimate: a byte-level BPE tokenizer never makes more tokens
 * than the UTF-8 bytes of its text (emoji and rare scripts included), plus the framing, and every
 * max_tokens of output is assumed used. Long-context rates apply if the bound crosses their line.
 */
export function worstCallUsd(model, system, prompt, maxTokens) {
  const inputBound = Buffer.byteLength(String(system ?? ""), "utf8") + Buffer.byteLength(String(prompt ?? ""), "utf8") + FRAMING_TOKENS;
  const r = ratesFor(model, inputBound);
  return (inputBound * r.input + maxTokens * r.output) / 1e6;
}

/** What a reply cost from its usage; a reply without usage is counted at the call's worst case. */
export function replyCost(model, msg, worstUsd) {
  const u = msg?.usage;
  if (!u || typeof u !== "object" || !(Number.isFinite(u.input_tokens) || Number.isFinite(u.output_tokens))) return worstUsd;
  const usd = messageCost(model, msg).usd;
  return Number.isFinite(usd) ? usd : worstUsd;
}

/**
 * The live labeller. `meter` is a SpendMeter with the owner's approved amount. `client` is an Anthropic
 * client; without one the cloud brain's gateway client is created from ANTHROPIC_API_KEY (loaded only here).
 */
export async function liveModel({ model = "haiku", meter, client = null, batch = BATCH, apiKey } = {}) {
  if (!(meter instanceof SpendMeter)) throw new Error("liveModel needs a SpendMeter with the approved amount");
  const id = MODEL_ALIASES[model] || model;
  if (!client) {
    const { createGatewayClient } = await import(pathToFileURL(path.join(repoRoot, "cloud", "brain", "src", "client.ts")).href);
    client = createGatewayClient({ apiKey, timeoutMs: 120_000 });
  }
  return {
    name: id,
    live: true,
    async label(dataset) {
      const labels = new Map();
      const counts = new Map();
      let inputTokens = 0;
      let outputTokens = 0;
      // The meter runs across datasets: this dataset's usage is the difference, never the running total.
      const spent0 = meter.spent;
      const calls0 = meter.calls;
      for (let i = 0; i < dataset.videos.length; i += batch) {
        const chunk = dataset.videos.slice(i, i + batch);
        const catalogue = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 150).map(([f]) => f);
        const prompt = userPrompt(dataset.niche, catalogue, chunk);
        const maxTokens = Math.min(8000, chunk.length * 24 + 200);
        const worst = worstCallUsd(id, SYSTEM, prompt, maxTokens);
        meter.check(worst);
        const msg = await client.messages.create({ model: id, max_tokens: maxTokens, system: SYSTEM, messages: [{ role: "user", content: prompt }] });
        meter.add(replyCost(id, msg, worst));
        inputTokens += msg?.usage?.input_tokens || 0;
        outputTokens += msg?.usage?.output_tokens || 0;
        const text = (msg.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
        for (const [vid, f] of parseLabels(text, chunk)) {
          labels.set(vid, f);
          counts.set(f, (counts.get(f) || 0) + 1);
        }
      }
      return { labels, usage: { calls: meter.calls - calls0, inputTokens, outputTokens, usd: meter.spent - spent0 } };
    },
  };
}
