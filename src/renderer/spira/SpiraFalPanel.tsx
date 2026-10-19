// «Любая модель fal» in the inspector (sprint 5a; the owner's local mode only — fal's terms). A search in
// fal's own catalogue (cloud.fal.models), a pick sets the Узел's endpoint; its input schema
// (cloud.fal.schema) gives the fields the person fills here and the media ports on the canvas (catalog.ts
// falNodeCard). The endpoint's id is only matched and sent, never shown: a model is its title and its
// category in words. Every change is the person's hand: applied at once (Т0); the estimate prices it
// (cloud.fal.estimate through the engine) and the run asks once per spend like any paid Узел.
import { useEffect, useState } from "react";
import { Button, NumberScrub, Select, Switch, TextArea, TextField } from "../../renderer-next";
import type { FalField, FalModel, GraphNode } from "./api";
import { categoryWords, falEditable, falFieldLabel, paramUnit } from "./catalog";
import { ensureFalSchema, searchFal, setFalEndpoint, setFalField, useSpira } from "./spira-store";
import { sm } from "./spira.messages";

type Found = { state: "idle" | "loading" | "ready" | "local" | "failed"; models: FalModel[] };

const UNIT_OF: Record<string, string> = { duration: "durationSec", seed: "seed" };
/** fal's frame sizes as ratios (language-neutral); other values as the endpoint names them. */
const VALUE: Record<string, string> = { square_hd: "1:1 HD", square: "1:1", portrait_4_3: "3:4", portrait_16_9: "9:16", landscape_4_3: "4:3", landscape_16_9: "16:9", portrait_hd: "9:16 HD", landscape_hd: "16:9 HD" };
/** Any other value as words, never as a code: «realistic_image» → «realistic image» (fal's own words, in English). */
const valueWords = (v: string): string => VALUE[v] ?? v.replace(/[_]+/g, " ").trim();

function FalFieldRow({ node, k, f, required }: { node: GraphNode; k: string; f: FalField; required: boolean }) {
  const t = sm.useT();
  const input = node.params?.input && typeof node.params.input === "object" && !Array.isArray(node.params.input) ? (node.params.input as Record<string, unknown>) : {};
  const raw = input[k];
  const label = falFieldLabel(t, k, f);
  const id = `sp-f-${node.id}-${k}`;
  const set = (v: unknown) => setFalField(node.id, k, v);
  let control: React.ReactNode = null;
  let labelled = true;
  if (f.enum?.length) {
    const values = f.enum.map(String);
    const cur = raw !== undefined ? String(raw) : f.default !== undefined ? String(f.default) : null;
    control = <Select size="s" id={id} label={label} options={values.map((v) => ({ value: v, label: valueWords(v) }))} value={cur} onChange={(v) => set(f.enum!.find((x) => String(x) === v))} />;
  } else if (f.type === "boolean") {
    control = <Switch id={id} checked={typeof raw === "boolean" ? raw : f.default === true} onChange={(e) => set(e.target.checked)} />;
  } else if (f.type === "number" || f.type === "integer") {
    const min = f.minimum ?? 0;
    const max = f.maximum ?? 1e6;
    const step = f.type === "integer" ? 1 : max - min <= 20 ? 0.1 : 1;
    const v = typeof raw === "number" ? raw : typeof f.default === "number" ? f.default : null;
    if (v === null) {
      control = (
        <Button size="s" variant="ghost" data-spira-unset="" onClick={() => set(min)}>
          {t("insp.unset")} · {t("insp.set")}
        </Button>
      );
    } else {
      labelled = false;
      control = <NumberScrub label={label} value={v} min={min} max={max} step={step} digits={step < 1 ? 1 : 0} unit={UNIT_OF[k] ? paramUnit(t, UNIT_OF[k]) : undefined} defaultValue={typeof f.default === "number" ? f.default : undefined} onChange={(n) => set(n)} />;
    }
  } else if (f.type === "array") {
    const list = Array.isArray(raw) ? raw.map(String) : [];
    const numeric = f.items?.type === "number" || f.items?.type === "integer";
    control = (
      <TextArea
        id={id}
        rows={2}
        value={list.join("\n")}
        onChange={(e) => {
          const lines = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 64);
          const out = numeric ? lines.map(Number).filter((n) => Number.isFinite(n)) : lines;
          set(out.length ? out : undefined);
        }}
      />
    );
  } else {
    const v = typeof raw === "string" ? raw : "";
    const long = /prompt|text|lyrics|script/.test(k) || (f.maxLength ?? 0) > 160;
    const placeholder = typeof f.default === "string" ? f.default : undefined;
    control = long ? (
      <TextArea id={id} rows={3} value={v} placeholder={placeholder} maxLength={f.maxLength} onChange={(e) => set(e.target.value ? e.target.value : undefined)} />
    ) : (
      <TextField id={id} size="s" value={v} placeholder={placeholder} maxLength={f.maxLength} onChange={(e) => set(e.target.value ? e.target.value : undefined)} />
    );
  }
  return (
    <div className="sp-row" data-spira-fal-field={k} title={f.description}>
      {labelled && (
        <label className="sp-row-label" htmlFor={id}>
          {label}
          {required && <span className="sp-req"> · {t("fal.required")}</span>}
        </label>
      )}
      <div className="sp-row-control">{control}</div>
    </div>
  );
}

export function SpiraFalPanel({ node }: { node: GraphNode }) {
  const t = sm.useT();
  const ep = typeof node.params?.endpointId === "string" ? node.params.endpointId : "";
  const got = useSpira((s) => (ep ? s.falSchemas[ep] : undefined));
  const title = useSpira((s) => (ep ? s.falTitles[ep] : undefined));
  const [searching, setSearching] = useState(!ep);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found>({ state: "idle", models: [] });
  const [again, setAgain] = useState(0);

  // another Узел in the inspector: its own search state
  useEffect(() => {
    setSearching(!ep);
    setQ("");
  }, [node.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ep) void ensureFalSchema(ep);
  }, [ep]);

  useEffect(() => {
    if (!searching) return;
    let alive = true;
    setFound((f) => ({ ...f, state: "loading" }));
    const timer = window.setTimeout(async () => {
      const r = await searchFal(q);
      if (!alive) return;
      setFound("error" in r ? { state: r.error, models: [] } : { state: "ready", models: r.models.slice(0, 12) });
    }, q ? 300 : 0);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [q, searching, again]);

  const schema = got && typeof got === "object" ? got : null;
  const name = schema?.title || title;
  const cat = categoryWords(t, schema?.category);
  const fields = schema ? falEditable(schema).sort(([a], [b]) => Number(schema.required.includes(b)) - Number(schema.required.includes(a))) : [];
  const media = schema ? Object.values(schema.fields).some((f) => f.file) : false;

  return (
    <section className="sp-fal" data-spira-fal="">
      <div className="sp-row" data-spira-fal-model="">
        <span className="sp-row-label">{t("p.endpointId")}</span>
        <span className="sp-row-control">
          <span className="sp-fal-name">{ep ? name || cat || t("fal.loading") : t("fal.none")}</span>
          {ep && name && cat && <span className="sp-fal-cat"> · {cat}</span>}
        </span>
      </div>
      {ep && !searching && (
        <Button size="s" variant="ghost" icon="search" data-spira-fal-change="" onClick={() => setSearching(true)}>
          {t("fal.change")}
        </Button>
      )}
      {searching && (
        <div className="sp-fal-search">
          <TextField
            size="s"
            icon="search"
            value={q}
            placeholder={t("fal.search")}
            aria-label={t("fal.search")}
            data-spira-fal-search=""
            onChange={(e) => setQ(e.target.value)}
            onClear={q ? () => setQ("") : undefined}
            clearLabel={t("close")}
            onKeyDown={(e) => {
              // Esc closes the search first (an endpoint already chosen stays), then the window
              if (e.key === "Escape" && (q || ep)) {
                e.preventDefault();
                e.stopPropagation();
                if (q) setQ("");
                else setSearching(false);
              }
            }}
          />
          {found.state === "loading" && !found.models.length && <p className="sp-quiet">{t("fal.searching")}</p>}
          {found.state === "local" && <p className="sp-quiet">{t("fal.localOnly")}</p>}
          {found.state === "failed" && (
            <div className="sp-quiet" role="alert">
              <p>{t("fal.failed")}</p>
              <Button size="s" onClick={() => setAgain((n) => n + 1)}>
                {t("list.retry")}
              </Button>
            </div>
          )}
          {found.state === "ready" && !found.models.length && <p className="sp-quiet">{t("fal.nothing")}</p>}
          {found.models.length > 0 && (
            <div className="sp-fal-list" role="list">
              {found.models.map((m) => {
                const words = categoryWords(t, m.category);
                const shown = m.title || words || t("untitled");
                return (
                  <button
                    key={m.endpointId}
                    type="button"
                    role="listitem"
                    className="sp-pick-item"
                    data-spira-fal-pick=""
                    aria-label={t("fal.pick", { name: shown })}
                    aria-current={m.endpointId === ep || undefined}
                    onClick={() => {
                      setFalEndpoint(node.id, m);
                      setSearching(false);
                      setQ("");
                    }}
                  >
                    <span className="sp-pick-name">{shown}</span>
                    {m.title && words && <span className="sp-pick-price">{words}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {ep && got === "loading" && <p className="sp-quiet">{t("fal.loading")}</p>}
      {ep && got === "failed" && (
        <div className="sp-quiet" role="alert">
          <p>{t("fal.schemaFailed")}</p>
          <Button size="s" onClick={() => void ensureFalSchema(ep)}>
            {t("list.retry")}
          </Button>
        </div>
      )}
      {schema && (
        <div className="sp-fal-fields" data-spira-fal-fields="">
          <h3 className="sp-insp-sect">{t("fal.fields")}</h3>
          {!fields.length && <p className="sp-quiet">{t("fal.noFields")}</p>}
          {fields.map(([k, f]) => (
            <FalFieldRow key={`${node.id}:${ep}:${k}`} node={node} k={k} f={f} required={schema.required.includes(k)} />
          ))}
          {media && <p className="sp-quiet">{t("fal.fileNote")}</p>}
        </div>
      )}
    </section>
  );
}
