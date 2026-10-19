// The inspector of the selected Узел (sprint 5a; DESIGN §4.9 rows): its name, the price before the run
// (the estimate's line for this Узел, else the catalogue's price), the model switch within its family and
// kind, and its params «Основные / Все» built from NodeCard.params and inputs with the «Взгляд» inputs.
// Ids never show: media lists are counted, the engine's own params (hook) are left out, values of enums
// are words. Every change is the person's hand: applied at once (Т0).
import { useRef, useState } from "react";
import { Button, NumberScrub, Segmented, Select, Switch, TextArea, TextField, useLang } from "../../renderer-next";
import type { GraphNode, NodeCard, ParamSpec, Source } from "./api";
import { FAL_TYPE, HIDDEN_PARAMS, MAIN_PARAMS, cardName, cardVariant, modelLine, paramLabel, paramUnit, portLabel, priceText, rangeText, siblings, typeWord, valueWord } from "./catalog";
import { SpiraFalPanel } from "./SpiraFalPanel";
import { byClaude, isPinned } from "./graph";
import { getSpira, nodeCard, removeNode, setModel, setParam, togglePin, useSpira } from "./spira-store";
import { sm } from "./spira.messages";

type View = "main" | "all";

function ParamRow({ node, k, spec }: { node: GraphNode; k: string; spec: ParamSpec }) {
  const t = sm.useT();
  const lang = useLang();
  const label = paramLabel(t, k, spec, lang);
  const raw = node.params?.[k];
  const id = `sp-p-${node.id}-${k}`;
  let control: React.ReactNode = null;
  if (spec.t === "string") {
    const v = typeof raw === "string" ? raw : typeof spec.default === "string" ? spec.default : "";
    const long = !spec.line && (spec.max ?? 0) > 160;
    control = long ? (
      <TextArea id={id} rows={3} value={v} maxLength={spec.max} onChange={(e) => setParam(node.id, k, e.target.value)} />
    ) : (
      <TextField id={id} size="s" value={v} maxLength={spec.max} onChange={(e) => setParam(node.id, k, spec.line ? e.target.value.replace(/[\r\n\t]/g, " ") : e.target.value)} />
    );
  } else if (spec.t === "number") {
    const unset = typeof raw !== "number" && typeof spec.default !== "number";
    const min = spec.min ?? 0;
    const max = spec.max ?? 1e9;
    const step = spec.integer ? 1 : max - min <= 20 ? 0.1 : 1;
    const v = typeof raw === "number" ? raw : typeof spec.default === "number" ? spec.default : min;
    control = unset ? (
      <Button size="s" variant="ghost" data-spira-unset="" onClick={() => setParam(node.id, k, Math.min(max, Math.max(min, v)))}>
        {t("insp.unset")} · {t("insp.set")}
      </Button>
    ) : (
      <NumberScrub label={label} value={v} min={min} max={max} step={step} digits={step < 1 ? 1 : 0} unit={paramUnit(t, k)} defaultValue={typeof spec.default === "number" ? spec.default : undefined} onChange={(n) => setParam(node.id, k, n)} />
    );
  } else if (spec.t === "boolean") {
    control = <Switch id={id} checked={typeof raw === "boolean" ? raw : spec.default === true} onChange={(e) => setParam(node.id, k, e.target.checked)} />;
  } else if (spec.t === "enum") {
    const values = spec.values || [];
    const v = typeof raw === "string" ? raw : typeof spec.default === "string" ? spec.default : null;
    const options = values.map((x) => ({ value: x, label: valueWord(t, k, x) }));
    control =
      values.length <= 3 ? (
        <Segmented size="s" label={label} options={options} value={(v ?? values[0] ?? "") as string} onChange={(x) => setParam(node.id, k, x)} />
      ) : (
        <Select size="s" label={label} options={options} value={v} onChange={(x) => setParam(node.id, k, x)} />
      );
  } else if (spec.t === "strings") {
    const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    control = <TextArea id={id} rows={3} value={list.join("\n")} onChange={(e) => setParam(node.id, k, e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, spec.max ?? 20))} />;
  }
  return (
    <div className="sp-row" data-spira-param={k}>
      {spec.t === "number" && !(typeof raw !== "number" && typeof spec.default !== "number") ? null : (
        <label className="sp-row-label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className="sp-row-control">{control}</div>
    </div>
  );
}

function sourceText(t: typeof sm.t, s: Source, nodes: GraphNode[], cards: NodeCard[], recipe: { field: string; label: Record<string, string> }[] | undefined, lang: string): string {
  if (s && typeof s === "object" && "node" in s) {
    const n = nodes.find((x) => x.id === s.node);
    const c = n ? nodeCard(n) : null;
    return `← ${cardName(t, c)}`;
  }
  if (s && typeof s === "object" && "field" in s) {
    const f = recipe?.find((x) => x.field === s.field);
    return t("insp.field", { name: f?.label?.[lang] || f?.label?.ru || "…" });
  }
  return t("insp.fromSpira");
}

/** A fal Узел whose endpoint's schema says what it makes (then «Что делаем» is not asked). */
function hasSchemaKind(node: GraphNode): boolean {
  const ep = node.params?.endpointId;
  const s = typeof ep === "string" ? getSpira().falSchemas[ep] : undefined;
  return !!(s && typeof s === "object" && s.kind);
}

/** The selected Узел; the same object while only its place on the canvas changes (a drag never re-renders the inspector). */
function useSelectedNode(): GraphNode | null {
  const last = useRef<GraphNode | null>(null);
  return useSpira((s) => {
    const n = s.doc?.graph.nodes.find((x) => x.id === s.selected) ?? null;
    const p = last.current;
    if (n && p && p.id === n.id && p.type === n.type && p.version === n.version && p.params === n.params && p.inputs === n.inputs && p.origin === n.origin && isPinned(p) === isPinned(n)) return p;
    last.current = n;
    return n;
  });
}

export function SpiraInspector() {
  const t = sm.useT();
  const lang = useLang();
  const hasDoc = useSpira((s) => !!s.doc);
  const catalog = useSpira((s) => s.catalog);
  // a fal Узел's ports and title follow its endpoint's schema
  useSpira((s) => s.falSchemas);
  useSpira((s) => s.falTitles);
  const estimate = useSpira((s) => (s.estimateSeq === s.estSeq ? s.estimate : null));
  const [view, setView] = useState<View>("main");
  const node = useSelectedNode();
  const doc = getSpira().doc;
  if (!hasDoc || !doc || !node)
    return (
      <aside className="sp-inspector" aria-label={t("insp.label")} data-spira-inspector="">
        <p className="sp-quiet">{t("insp.empty")}</p>
      </aside>
    );
  const card = nodeCard(node);
  const fal = node.type === FAL_TYPE;
  const models = siblings(catalog, card);
  const est = estimate?.perNode[node.id];
  const price = est ? (est.priceLine ?? (est.cached && est.cached >= (est.instances ?? 1) ? t("insp.cached") : est.credits[1] > 0 ? t("insp.est", { credits: rangeText(est.credits) }) : t("price.free"))) : card ? priceText(t, card) : t("price.unknown");
  // a model card fixes kind and model (the switch below changes the model); the any-model card edits both
  // «Любая модель fal»: its endpoint and input are its own panel; its kind only when the schema does not say it
  // a number with one possible value is no choice (numImages is 1: a job delivers one file) — shown only when the Узел holds another value
  const fixed = (k: string, p: { t: string; min?: number; max?: number }) => p.t === "number" && typeof p.min === "number" && p.min === p.max && (node.params?.[k] === undefined || node.params?.[k] === p.min);
  const params = Object.entries(card?.params ?? {}).filter(([k, p]) => p.t !== "object" && !HIDDEN_PARAMS.has(k) && !fixed(k, p) && !(k === "model" && card?.model) && !(k === "kind" && card?.kind && !fal) && !(fal && (k === "endpointId" || (k === "kind" && hasSchemaKind(node)))));
  // «Основные»: what the catalogue marks main (and the required ones); a card without marks: our short list
  const marked = params.some(([, p]) => p.main);
  const shown = view === "all" ? params : params.filter(([k, p]) => p.required || (marked ? p.main : MAIN_PARAMS.has(k)));
  const media = ["mediaIds", "paths"].reduce((n, k) => n + (Array.isArray(node.params?.[k]) ? (node.params![k] as unknown[]).length : 0), 0) + (typeof node.params?.mediaId === "string" ? 1 : 0);
  return (
    <aside className="sp-inspector" aria-label={t("insp.label")} data-spira-inspector="" data-node={node.id}>
      <header className="sp-insp-head" data-by={byClaude(node) ? "claude" : undefined}>
        <h2 className="sp-insp-name">{cardName(t, card)}</h2>
        <span className="sp-insp-sub">{card ? cardVariant(t, card, true) : ""}</span>
        {isPinned(node) && <span className="sp-node-pin">{t("insp.pinned")}</span>}
        {byClaude(node) && <p className="sp-insp-claude">{t("insp.byClaude")}</p>}
      </header>
      <div className="sp-row" data-spira-node-price="">
        <span className="sp-row-label">{t("insp.priceBefore")}</span>
        <span className="sp-row-control g-num">{price}</span>
      </div>
      {models.length > 1 && card?.model && (
        <div className="sp-row" data-spira-model="">
          <span className="sp-row-label">{t("insp.model")}</span>
          <div className="sp-row-control">
            <Select
              size="s"
              label={t("insp.model")}
              value={card.model}
              options={models.map((m) => ({ value: m.model!, label: modelLine(t, m), hint: priceText(t, m) }))}
              onChange={(v) => {
                const next = models.find((m) => m.model === v);
                if (next) setModel(node.id, next);
              }}
            />
          </div>
        </div>
      )}
      {fal && <SpiraFalPanel node={node} />}
      <div className="sp-insp-view">
        <Segmented<View>
          size="s"
          label={t("insp.view")}
          value={view}
          onChange={setView}
          options={[
            { value: "main", label: t("insp.main") },
            { value: "all", label: t("insp.all") },
          ]}
        />
      </div>
      <div className="sp-insp-params">
        {!params.length && <p className="sp-quiet">{t("insp.noParams")}</p>}
        {shown.map(([k, spec]) => (
          <ParamRow key={`${node.id}:${k}`} node={node} k={k} spec={spec} />
        ))}
        {view === "all" && media > 0 && (
          <div className="sp-row">
            <span className="sp-row-label">{t("p.mediaIds")}</span>
            <span className="sp-row-control">{t("insp.media", { n: media })}</span>
          </div>
        )}
        {view === "all" && card && card.inputs.length > 0 && (
          <section className="sp-insp-ports" data-spira-inputs="">
            <h3 className="sp-insp-sect">{t("insp.inputs")}</h3>
            {card.inputs.map((p) => {
              const src = node.inputs?.[p.name] || [];
              return (
                <div key={p.name} className="sp-row">
                  <span className="sp-row-label">{portLabel(t, p.name, p.type)}</span>
                  <span className="sp-row-control">{src.length ? src.map((s) => sourceText(t, s, doc.graph.nodes, catalog, doc.graph.recipe?.fields, lang)).join(", ") : `${typeWord(t, p.type)} · ${p.optional ? t("insp.optional") : t("insp.notConnected")}`}</span>
                </div>
              );
            })}
          </section>
        )}
      </div>
      <div className="sp-insp-foot">
        <Button size="s" variant="ghost" icon="pin" title={t("insp.pinHint")} aria-pressed={isPinned(node)} data-spira-pin="" onClick={() => togglePin(node.id)}>
          {isPinned(node) ? t("insp.unpin") : t("insp.pin")}
        </Button>
        <Button size="s" variant="ghost" icon="trash" onClick={() => removeNode(node.id)}>
          {t("insp.remove")}
        </Button>
      </div>
    </aside>
  );
}
