// MCP tools of the Спира (sprint 5a «Спира»; note 15 §5 «Как Claude строит, правит и объясняет спиру», §8, §15;
// note 19 §1: «Спира — это workflow, узел — node»; 13 №379–№382, №403, №435, №443–№445). Registration only:
// every tool forwards to the editor's spira.* engine commands (src/engine/spira/commands.ts, Contract C),
// which run with the bridge's context {source: "claude", client}: who started a run is journaled, and a run
// Claude started asks the creator in Gargona's window once per paid instance (spira.ask), the yes being
// cloud-confirm's one-time ticket for that instance, so the person is asked once, never twice and never not
// at all. The names stay graph_* in code (note 19 §1 «В коде ничего не переименовываем»).
//
//   graph_list          spira.list                   graph_estimate  spira.estimate {id | graph, fields?, node?, budgetCredits?}
//   graph_catalog       spira.catalog {lang?}        graph_run       spira.run {id, fields?, estimateId?, budgetCredits?, allowPartial?}
//   graph_get           spira.open {id}              graph_step      spira.step {id, node, fields?, estimateId?, budgetCredits?}
//   graph_create        spira.create {name?, from?}  graph_status    spira.runState {runId} | spira.runs {id?}
//   graph_save_recipe   spira.save {id?, graph, version}   graph_cancel  spira.cancel {runId | all}
//   graph_resume        spira.resume {runId, retryFailed?, budgetCredits?}
//
// Never here: spira.approve, spira.asks, spira.delete and a resume's unknownPaid / choices — the person's own
// decisions in Gargona's window (the engine refuses them for Claude too: ui_only) — and rerunEdits (an edit cut
// off by a crash may have half-applied, a head step may have spent: the person looks first; ui_only too). The
// engine also refuses a resume that raises the run's cap (ui_only) and leaves out a third-party tick Claude adds. Each handler forwards only
// the fields it lists, so an extra argument never reaches the engine.
//
// The tools are registered only when the editor offers spira.run (server.ts gated groups) or
// GARGONA_SPIRA_TOOLS=1. In Gargona's Brain (brain.ts gargonaToolDecision) the reads, the estimate, the status
// and the stop are free, create and save are edits, and run / step / resume carry no Brain money card: the
// Спира asks per paid instance itself (one question, not two).
import { z } from "zod";

type Rpc = (method: string, params?: any) => Promise<any>;
type Tool = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: (a: any) => Promise<any>) => void;
type Content = { type: "text"; text: string };

const text = (s: any): { content: Content[] } => ({ content: [{ type: "text", text: typeof s === "string" ? s : JSON.stringify(s, null, 2) }] });

/** The words people use (note 19 §1): searching for any of them finds these tools. */
const WORDS = "Спира — это workflow, узел — node: a Спира (Spira; воркфлоу, pipeline, рецепт, recipe) is a saved plan of a job made of Узлы (Knots; nodes, ноды; for a beginner Шаги, steps) joined by cords.";
/** The habits every run follows (13 №379–№382; note 15 §8, §15). */
const MONEY =
  "Estimate first (graph_estimate) and tell the creator the price range in one line. Every paid step (a generation) asks the creator in Gargona's window, once, with its price, before it spends: you cannot answer that question and must not ask it again in chat; no answer is a no (the run waits before that step, nothing spent on it). Nothing is ever spent above the run's reserve and its ceiling, and a paid step that already ran is never paid twice.";
const SHAPE =
  "A graph is {schema: \"gargona.graph/1\", id, name, version, nodes: [{id, type, version, params, inputs: {port: [{node, port} | {value} | {field}]}}], recipe?: {fields: [...]}, policy?}; node types, ports and params come from graph_catalog.";

/** Only these keys of `a`, and only the ones given. */
function only(a: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (a && a[k] !== undefined) out[k] = a[k];
  return out;
}

const id = z.string().min(1).max(64).describe("The Спира's id (graph_list)");
const runId = z.string().min(1).max(64).describe("The run's id (graph_run, graph_status)");
const fields = z.record(z.string(), z.any()).optional().describe("Values of the Спира's recipe fields for this run (graph.recipe.fields), by field name");
const estimateId = z.string().max(80).optional().describe("The estimateId graph_estimate gave: a price that grew since, or a changed Спира, stops the start for a new estimate");
const budget = z.number().min(0).max(1_000_000).optional().describe("A ceiling in credits for this run: it stops before a step that would go above. It never replaces the creator's yes for each paid step");
const graph = z.record(z.string(), z.any());

/** The Спира's tools. `rpc` reaches the editor's spira.* commands. */
export function registerGraphTools(T: Tool, rpc: Rpc) {
  T(
    "graph_list",
    `${WORDS} Lists the project's Спиры with their ids, names, versions and whether each is ready to run. Start here when the creator talks about a workflow, a recipe, nodes or repeating a job on new material. Free.`,
    {},
    async () => text(await rpc("spira.list")),
  );
  T(
    "graph_catalog",
    `The Узлы (nodes, ноды) a Спира (workflow) can use, by family: their ports (inputs and outputs with types), params, which are paid, and the Gargona Cloud models usable as generation Узлы with their prices. Read before building or editing a Спира. Free.`,
    { lang: z.enum(["ru", "uz", "en"]).optional().describe("Language of the labels (default: the editor's)"), refresh: z.boolean().optional().describe("Read the cloud catalogue again") },
    async (a) => text(await rpc("spira.catalog", only(a, ["lang", "refresh"]))),
  );
  T(
    "graph_get",
    `One Спира (workflow): its graph, version and the issues that would stop a run. ${SHAPE} Free.`,
    { id },
    async (a) => text(await rpc("spira.open", only(a, ["id"]))),
  );
  T(
    "graph_create",
    `${WORDS} Creates a new Спира in the project, empty or from a graph you pass (from). Build it from the catalogue's Узлы (graph_catalog), plan it by stages first and tell the creator the plan with its price (graph_estimate). Returns its id and version. Spends nothing.`,
    { name: z.string().min(1).max(120).optional().describe("The Спира's name the creator sees"), from: graph.optional().describe(`A graph to start from. ${SHAPE}`) },
    async (a) => text(await rpc("spira.create", only(a, ["name", "from"]))),
  );
  T(
    "graph_save_recipe",
    `Save or edit a Спира (workflow, рецепт): pass the whole graph (as graph_get returns it, with your changes) and the version you read; a newer version on disk is refused, so read it again first. ${SHAPE} Recipe fields (graph.recipe.fields) are the few values the creator fills at each run. A save is never refused for the graph's issues: they come back in the answer and a run refuses them, so fix them. A third-party spend tick (policy.thirdPartySpend, a head that may spend in its own service) is the creator's: you may keep or remove one, never add one — a tick you add is left out and the answer says so (ticksDropped, notice); tell the creator to tick it in Gargona's window. Spends nothing.`,
    { id: id.optional().describe("The Спира being edited (default: graph.id)"), graph: graph.describe("The whole graph"), version: z.number().int().min(0).describe("The version you read (graph_get / graph_create)") },
    async (a) => text(await rpc("spira.save", only(a, ["id", "graph", "version"]))),
  );
  T(
    "graph_estimate",
    `The price of a Спира run before it starts: credits low–high for the whole Спира (or one Узел with node), per paid Узел, cached steps that cost nothing, and Claude's token caps. Always call before graph_run or graph_step and tell the creator the range; pass its estimateId to the run. Give a saved Спира's id, or a graph to price before saving. Free.`,
    { id: id.optional(), graph: graph.optional().describe("An unsaved graph to price"), fields, node: z.string().max(64).optional().describe("Price one Узел and what it needs"), budgetCredits: budget },
    async (a) => text(await rpc("spira.estimate", only(a, ["id", "graph", "fields", "node", "budgetCredits"]))),
  );
  T(
    "graph_run",
    `${WORDS} Runs a saved Спира and answers at once with its runId; the run goes on in Gargona (poll graph_status). ${MONEY} One run per Спира at a time.`,
    { id, fields, estimateId, budgetCredits: budget, allowPartial: z.boolean().optional().describe("When the estimate's top is above the ceiling: start anyway and stop BEFORE the step that would cross it (only what was done is paid)") },
    async (a) => text(await rpc("spira.run", only(a, ["id", "fields", "estimateId", "budgetCredits", "allowPartial"]))),
  );
  T(
    "graph_step",
    `Runs one Узел (node) of a saved Спира and the Узлы it needs (finished ones come from the cache, free), to try or redo a step. Answers at once with its runId. ${MONEY}`,
    { id, node: z.string().min(1).max(64).describe("The Узел's id in the graph"), fields, estimateId, budgetCredits: budget },
    async (a) => text(await rpc("spira.step", only(a, ["id", "node", "fields", "estimateId", "budgetCredits"]))),
  );
  T(
    "graph_status",
    "A Спира run's state (runId): running, waiting (for the creator's yes, a choice or Claude, and why), done, failed, stopped or interrupted; each Узел's instances, credits spent and reserved. Without runId: the newest runs (of one Спира with id). A paid instance whose status is unknown may have been charged: tell the creator and leave it to them in Gargona's window; never run it again yourself. Free.",
    { runId: runId.optional(), id: id.optional() },
    async (a) => text(a?.runId ? await rpc("spira.runState", only(a, ["runId"])) : await rpc("spira.runs", only(a, ["id"]))),
  );
  T(
    "graph_cancel",
    "«Стоп всё» for Спиры: stops a run (runId) or every run (all) before its next step; a generation in flight is cancelled and its unused reserve comes back. Free.",
    { runId: runId.optional(), all: z.boolean().optional().describe("Stop every run") },
    async (a) => {
      if (a?.all === true) return text(await rpc("spira.cancel", { all: true }));
      if (!a?.runId) throw new Error("give runId, or all: true");
      return text(await rpc("spira.cancel", only(a, ["runId"])));
    },
  );
  T(
    "graph_resume",
    `Continues a Спира run that waits, stopped or was interrupted (a crash, the app closed) from its journal: finished Узлы do not run again and no paid step is paid twice. Every paid step still to run asks the creator again, one question each. A paid step of unknown outcome (sent before a crash, no answer), an edit cut off in the middle and a head step cut off while the head worked (it may have spent in its own service) are the creator's decisions in Gargona's window; this tool cannot resend, skip or run them again. Once you resume a run, every later paid step of it asks the creator, even inside a budget. budgetCredits can keep or lower the run's ceiling, never raise it (only the creator can: ui_only). ${MONEY}`,
    { runId, retryFailed: z.boolean().optional().describe("Run the failed instances again (a paid one asks again)"), budgetCredits: budget.describe("Keep or lower the run's ceiling in credits (raising it is the creator's: ui_only)") },
    async (a) => text(await rpc("spira.resume", only(a, ["runId", "retryFailed", "budgetCredits"]))),
  );
}

/** Names of the Спира's tools (tests, the Brain's policy). */
export const GRAPH_TOOLS = ["graph_list", "graph_catalog", "graph_get", "graph_create", "graph_save_recipe", "graph_estimate", "graph_run", "graph_step", "graph_status", "graph_cancel", "graph_resume"] as const;
