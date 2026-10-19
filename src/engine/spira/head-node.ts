// head.task (sprint 5a «Спира», part 3; note 15 §15; Contract D): one step on a connected head (the GPT image
// bridge, ElevenLabs, Tripo, Higgsfield…), run by the app (spira-main: Claude Code limited to that head's tools
// and media_import). One palette card per connected head (spira.catalog, from wiring.heads), one Узел type
// built per Узел from the catalogue snapshot like gen:<model>:
//
//   params   head (its server name), instruction, expect (image | video | audio | 3d | text), maxTokens, name
//   ports    inputs (anything: media go to the head by their files) → media (List of the expected kind) + text
//
// Third-party money (note 15 §15). A head may spend the person's credits in its own service, which the Спира
// cannot see or cap. So the step needs BOTH:
//   - the tick in the Спира's rules, policy.thirdPartySpend[head] = true (graph.ts: the issue head_spend
//     otherwise; the Спира saves, it never runs), and
//   - a yes at every run (NodeDef.permit): asked before the step's first instance whatever the budget and
//     whoever started the run, even the person's own run with a budget; journaled (node.permit) and held
//     for this Узел in this run (a resume after a crash does not ask again; a new run does).
// The app is told both (SpiraHeadTask.spend, .approved) and asks no second question.
//
// Results come back as project media ids (the head imported them, their passport naming the head) or as
// files the Спира imports through media.import with the import guard (wiring.importPaths) and a passport
// naming the head (connector {head}). Only media of the expected kind count; none at all fails the step.
// A crash while the head works waits for the person (head_interrupted): running it again may spend again.
import type { GraphNode, Item, NodeDef, NodeResult, ParamSpec, PortSpec, PortType, SpiraHeadInfo, SpiraHeadTask } from "./types";
import { SpiraHalt } from "./types";
import { boundContext, itemOfMedia, localPathProblem, p, safeText } from "./kit";
import type { SpiraLang } from "./texts";

export const HEAD_TYPE = "head.task";
/** A head's server name (Heads: its id). */
export const HEAD_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,119}$/;
export const HEAD_EXPECTS = ["image", "video", "audio", "3d", "text"] as const;
/** Media and files one head step brings back at most. */
const HEAD_RESULTS_MAX = 20;
const TEXT_MAX = 8000;
export const HEAD_LABEL: Record<SpiraLang, string> = { ru: "Голова", uz: "Bosh", en: "Head" };

export const HEAD_PARAMS: Readonly<Record<string, ParamSpec>> = {
  head: { t: "string", max: 120, min: 1, required: true, pattern: HEAD_NAME, line: true },
  instruction: { t: "string", max: 2000, min: 1, required: true },
  expect: { t: "enum", values: HEAD_EXPECTS, default: "text" },
  /** The hard cap of the Claude process that drives the head (note 15 §8 rule 1). */
  maxTokens: { t: "number", min: 64, max: 8000, integer: true, default: 2000 },
  name: { t: "string", max: 120, line: true },
};

const portOf = (expect: string): PortType => (expect === "image" || expect === "video" || expect === "audio" || expect === "3d" ? expect : "text");
/** A medium of the expected kind (a 3D model is a file; an animated composition counts as video). */
const fits = (expect: string, kind: string) => (expect === "3d" ? kind === "file" : kind === expect || (expect === "video" && kind === "motion"));
const expectOf = (v: unknown): string => ((HEAD_EXPECTS as readonly string[]).includes(String(v)) ? String(v) : "text");

/** The head's label as the person reads it (the app's label, else its name). */
export const headLabelOf = (name: string, heads?: readonly SpiraHeadInfo[] | null): string => safeText(heads?.find((h) => h.name === name)?.label || name, 120);

/** The ports of a head Узел expecting `expect` (the card shows the default, text). */
export function headPorts(expect: string): { inputs: PortSpec[]; outputs: PortSpec[] } {
  const inputs: PortSpec[] = [{ name: "inputs", type: "any", list: true, multi: true, optional: true }];
  const outputs: PortSpec[] = expect === "text" ? [{ name: "text", type: "text" }] : [{ name: "media", type: portOf(expect), list: true }, { name: "text", type: "text" }];
  return { inputs, outputs };
}

/**
 * The head Узел of one Узел of a Спира. heads: the app's list (null: not known now — the head is not checked
 * by name, and the run asks the app anyway).
 */
export function headNodeDef(node?: GraphNode, heads?: readonly SpiraHeadInfo[] | null): NodeDef {
  const q = node ? p(node) : {};
  const expect = expectOf(q.expect);
  const name = typeof q.head === "string" ? q.head : "";
  const info = name ? heads?.find((h) => h.name === name) : undefined;
  const shown = info ? safeText(info.label || name, 120) : "";
  const { inputs, outputs } = headPorts(expect);
  return {
    type: HEAD_TYPE,
    version: "1",
    family: "head",
    label: shown ? { ru: `${HEAD_LABEL.ru} · ${shown}`, uz: `${HEAD_LABEL.uz} · ${shown}`, en: `${HEAD_LABEL.en} · ${shown}` } : HEAD_LABEL,
    inputs,
    outputs,
    params: HEAD_PARAMS as Record<string, ParamSpec>,
    repeat: "claude",
    paid: false,
    cacheable: false,
    // the app drives the head with Claude Code under maxTokens: it counts in the estimate's Claude caps
    claudeTask: true,
    rerunSafe: false,
    interrupted: "head_interrupted",
    main: ["head", "instruction", "expect"],
    permit: (params) => (typeof params.head === "string" && params.head ? { kind: "head", head: params.head } : null),
    thirdPartyHead: (n) => {
      const h = p(n).head;
      return typeof h === "string" && h ? h : undefined;
    },
    check(_n, add) {
      // the app's list known: a head it does not list never runs; one that is listed but cannot run now neither
      if (!heads || !name || !HEAD_NAME.test(name)) return;
      if (!info) add("params.head", "head_unknown", { head: safeText(name, 120) });
      else if (!info.connected) add("params.head", "head_offline", { head: shown || name });
    },
    async run(ctx): Promise<NodeResult> {
      const params = ctx.params;
      const want = expectOf(params.expect);
      const label = headLabelOf(params.head, heads);
      const context = boundContext(ctx.inputs.inputs ?? []);
      // the tick is checked with the Спира (graph.ts) and the yes asked for this run before this instance (executor)
      const task: SpiraHeadTask = { runId: ctx.runId, node: ctx.node.id, head: params.head, instruction: params.instruction, expect: want, maxTokens: params.maxTokens, inputs: context.items, by: { ...ctx.by }, spend: true, approved: true, label: safeText(typeof params.name === "string" && params.name.trim() ? params.name : `${HEAD_LABEL[ctx.lang] ?? HEAD_LABEL.ru} · ${label}`, 120), ...(context.cut ? { contextCut: true } : {}) };
      const r = await ctx.host.head(task);
      if (!r || typeof r !== "object") throw new SpiraHalt("head_unavailable", "waiting", { head: label });
      const media: Item[] = [];
      if (want !== "text") {
        const ids = (Array.isArray(r.mediaIds) ? r.mediaIds : []).filter((x): x is string => typeof x === "string").slice(0, HEAD_RESULTS_MAX);
        for (const id of ids) {
          const m = await ctx.host.media(id);
          if (m && fits(want, m.kind)) media.push(itemOfMedia(m));
        }
        const files = (Array.isArray(r.files) ? r.files : []).filter((x): x is string => typeof x === "string").slice(0, HEAD_RESULTS_MAX);
        if (files.length) {
          const bad = files.find((f) => localPathProblem(f));
          if (bad !== undefined) throw new Error(`the head «${label}» returned a file that is not a full local path: ${safeText(bad, 120)}`);
          // the import guard decides (files outside the project ask the person); the passport names the head
          const imp = await ctx.host.invoke("media.import", { paths: files, report: true, connector: { head: params.head, kind: want } });
          const added: any[] = Array.isArray(imp?.added) ? imp.added : Array.isArray(imp) ? imp : [];
          for (const a of added) {
            const m = typeof a?.id === "string" ? await ctx.host.media(a.id) : null;
            if (m && fits(want, m.kind) && !media.some((x) => x.mediaId === m.id)) media.push(itemOfMedia(m));
          }
        }
        if (!media.length) throw new Error(`the head «${label}» brought back no ${want}`);
      }
      const text: Item = { kind: "text", text: safeText(r.text, TEXT_MAX, false) };
      return { outputs: want === "text" ? { text: [text] } : { media, text: [text] }, ...(typeof r.usd === "number" && Number.isFinite(r.usd) ? { claudeUsd: r.usd } : {}), ...(context.cut ? { contextCut: true } : {}) };
    },
  };
}
