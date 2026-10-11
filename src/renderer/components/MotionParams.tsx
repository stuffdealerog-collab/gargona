// Inspector section for motion compositions (DESIGN §4.9, §5.5 Моушн): edit the composition's params
// directly — Claude wrote the code, the creator tweaks the content without asking. Params are grouped
// (Текст · Цвета · Стиль · Положение и числа · Данные), colours are swatches, fonts and options are
// menus; «Изменить с Claude» and «Открыть код» close the section.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MediaItem } from "../../shared/types";
import { Button, Select, useLang, type SelectOption } from "../../renderer-next";
import { draftToBrain, rpc, toast } from "../store";
import { ClaudeDot, KeyGuard, NumberField, Section, SyncInput, ValueRow, hexLabel, toHex, useDecimal, withAlpha } from "../ws/side-fields";
import { clearClaudeChange, useClaudeChanges, type FieldChange, type FieldValue } from "../ws/side-state";
import { templateName, useTemplates, type ParamDef } from "../ws/side-templates";
import { ENUM_LABEL, PARAM_LABEL, m } from "../ws/side.messages";
import "../ws/side.css";

const FONTS = [
  "Inter Variable",
  "Montserrat Variable",
  "Manrope Variable",
  "Unbounded Variable",
  "Playfair Display Variable",
  "Oswald Variable",
  "JetBrains Mono Variable",
  "Rubik Variable",
  "Russo One",
  "Bebas Neue",
];
/** Content fonts without Cyrillic (DESIGN §3.5: flag them for RU / UZ projects). */
const NO_CYRILLIC = new Set(["Bebas Neue"]);

type Group = "text" | "colors" | "style" | "layout" | "data";
const GROUPS: Group[] = ["text", "colors", "style", "layout", "data"];

function inferType(v: unknown): string {
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return /^#[0-9a-f]{3,8}$/i.test(v) || /^rgba?\(/i.test(v) ? "color" : "string";
  return "json";
}

function groupOf(type: string): Group {
  if (type === "color") return "colors";
  if (type === "font" || type === "enum" || type === "boolean") return "style";
  if (type === "number") return "layout";
  if (type === "json") return "data";
  return "text";
}

function useParamLabel(): (k: string) => string {
  const t = PARAM_LABEL.useT();
  return (k) => {
    const known = t(k as "text");
    if (known !== k) return known;
    return k
      .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
      .replace(/[-_]/g, " ")
      .replace(/^./, (c) => c.toUpperCase());
  };
}

/** A colour the creator typed: #rgb, #rrggbb, #rrggbbaa or rgb()/rgba() with numbers in range. */
function parseColor(text: string): string | null {
  const v = text.trim().replace(/\s+/g, "");
  if (/^#?[0-9a-f]{3}$/i.test(v) || /^#?[0-9a-f]{6}$/i.test(v) || /^#?[0-9a-f]{8}$/i.test(v)) return (v.startsWith("#") ? v : `#${v}`).toLowerCase();
  const mm = v.match(/^rgba?\((\d{1,3}),(\d{1,3}),(\d{1,3})(?:,(0|1|0?\.\d+|1\.0+))?\)$/i);
  if (!mm || [mm[1], mm[2], mm[3]].some((n) => Number(n) > 255)) return null;
  return mm[4] === undefined ? `rgb(${mm[1]},${mm[2]},${mm[3]})` : `rgba(${mm[1]},${mm[2]},${mm[3]},${Number(mm[4])})`;
}

/**
 * Colour param as a swatch. The native picker fires `input` continuously while dragging; only the end
 * of the gesture (`change`, when the picker commits or closes) becomes one motion.update: one
 * version, one undo step, one filmstrip render. The code under it is a field: an exact HEX or an
 * rgba() with its translucency, committed on Enter or blur.
 */
function ColorField({ label, value, onChange, field, dot }: { label: string; value: string; onChange: (v: string) => void; field: string; dot?: ReactNode }) {
  const tm = m.useT();
  const ref = useRef<HTMLInputElement>(null);
  const [live, setLive] = useState(toHex(String(value || "")));
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    setLive(toHex(String(value || "")));
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const commit = () => {
      const { value: cur, onChange: send } = latest.current;
      if (el.value.toLowerCase() === toHex(String(cur || "")).toLowerCase()) return;
      send(withAlpha(el.value, String(cur || "")));
    };
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, []);
  return (
    <div className="sd-color" data-inspector-field={field}>
      <label className="sd-swatch" style={{ ["--sw" as string]: live }}>
        <input ref={ref} type="color" value={live} aria-label={label} onChange={(e) => setLive(e.target.value)} />
      </label>
      <span className="sd-color-text">
        <span className="sd-color-name">
          {dot}
          {label}
        </span>
        <SyncInput
          className="sd-hex sd-hex-input"
          ariaLabel={tm("mo.hex", { name: label })}
          value={hexLabel(String(value || ""))}
          onCommit={(text) => {
            const c = parseColor(text);
            if (!c) {
              toast(tm("mo.badColor"), "error");
              return false;
            }
            if (c.toLowerCase() !== String(value || "").toLowerCase()) onChange(c);
          }}
        />
      </span>
    </div>
  );
}

function Field({
  name,
  def,
  value,
  onChange,
  change,
  onRevert,
}: {
  name: string;
  def: ParamDef;
  value: unknown;
  onChange: (v: unknown) => void;
  change?: FieldChange;
  onRevert: (to: FieldValue) => void;
}) {
  const tm = m.useT();
  const te = ENUM_LABEL.useT();
  const lang = useLang();
  const labelOf = useParamLabel();
  const label = labelOf(name);
  // the template's own descriptions are English: a tooltip only where they read naturally
  const hint = lang === "en" ? def.description || undefined : undefined;
  const field = `param:${name}`;
  const showVal = (v: FieldValue) => (typeof v === "string" ? (v.length > 24 ? `«${v.slice(0, 24)}…»` : `«${v}»`) : String(v));
  const dot = change ? <ClaudeDot text={tm("changed", { a: showVal(change.from), b: showVal(change.to) })} onRevert={() => onRevert(change.from)} /> : null;
  const lbl = (
    <span className="lbl sd-lbl" title={hint}>
      {dot}
      <span className="sd-lbl-text">{label}</span>
    </span>
  );
  switch (def.type) {
    case "boolean":
      return (
        <div className="row sd-row sd-row-plain" data-inspector-field={field}>
          {lbl}
          <span className="sd-ctl">
            <input type="checkbox" role="switch" className="g-switch" aria-label={label} checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          </span>
          <span className="sd-reset" />
        </div>
      );
    case "number": {
      const n = Number(value);
      const unit01 = typeof def.default === "number" && Math.abs(def.default) <= 1 && !Number.isInteger(def.default) && n >= 0 && n <= 1;
      const integer = Number.isInteger(n) && (typeof def.default !== "number" || Number.isInteger(def.default));
      const step = unit01 ? 0.01 : integer ? 1 : 0.01;
      if (unit01)
        return (
          <ValueRow
            label={label}
            field={field}
            value={n}
            min={0}
            max={1}
            step={0.01}
            scale={100}
            unit="%"
            def={typeof def.default === "number" ? def.default : undefined}
            changed={change}
            onRevert={onRevert}
            onChange={(v) => onChange(v)}
          />
        );
      return (
        <ValueRow
          label={label}
          field={field}
          value={isFinite(n) ? n : 0}
          min={-1e7}
          max={1e7}
          step={step}
          slider={false}
          def={typeof def.default === "number" ? def.default : undefined}
          changed={change}
          onRevert={onRevert}
          onChange={(v) => onChange(v)}
        />
      );
    }
    case "font": {
      const fonts = [...new Set([String(value), ...FONTS])].filter(Boolean);
      const opts: SelectOption<string>[] = fonts.map((f) => ({ value: f, label: f.replace(/ Variable$/, ""), hint: NO_CYRILLIC.has(f) && lang !== "en" ? tm("mo.noCyr") : undefined }));
      return (
        <div className="row sd-row sd-row-plain" data-inspector-field={field}>
          {lbl}
          <span className="sd-ctl">
            <KeyGuard>
              <Select size="s" label={label} options={opts} value={String(value)} onChange={(v) => onChange(v)} className="sd-select" />
            </KeyGuard>
          </span>
          <span className="sd-reset" />
        </div>
      );
    }
    case "enum": {
      const opts: SelectOption<string>[] = (def.options || [String(value)]).map((o) => {
        const human = te(o as "left");
        return { value: o, label: human !== o ? human : o };
      });
      return (
        <div className="row sd-row sd-row-plain" data-inspector-field={field}>
          {lbl}
          <span className="sd-ctl">
            <KeyGuard>
              <Select size="s" label={label} options={opts} value={String(value)} onChange={(v) => onChange(v)} className="sd-select" />
            </KeyGuard>
          </span>
          <span className="sd-reset" />
        </div>
      );
    }
    case "json":
      return (
        <div className="sd-row-block" data-inspector-field={field}>
          <span className="sd-block-label">
            {dot}
            {label}
          </span>
          <SyncInput
            as="textarea"
            rows={3}
            className="sd-textarea sd-mono"
            ariaLabel={label}
            value={JSON.stringify(value, null, 0)}
            onCommit={(v) => {
              try {
                const j = JSON.parse(v);
                if (JSON.stringify(j) !== JSON.stringify(value)) onChange(j);
              } catch {
                toast(tm("mo.badJson"), "error");
                return false;
              }
            }}
          />
        </div>
      );
    default: {
      const text = String(value ?? "");
      const multi = text.includes("\n") || text.length > 34;
      return (
        <div className="sd-row-block" data-inspector-field={field}>
          <span className="sd-block-label" title={hint}>
            {dot}
            {label}
          </span>
          {multi ? (
            <SyncInput as="textarea" rows={2} className="sd-textarea" ariaLabel={label} value={text} onCommit={(v) => void (v !== value && onChange(v))} />
          ) : (
            <SyncInput className="g-input sd-text" ariaLabel={label} value={text} onCommit={(v) => void (v !== value && onChange(v))} />
          )}
        </div>
      );
    }
  }
}

export default function MotionParams({ media, clipName }: { media: MediaItem; clipName: string }) {
  const t = m.useT();
  const dec = useDecimal();
  const tpls = useTemplates();
  const changes = useClaudeChanges(`media:${media.id}`);
  const params = media.motion?.params || {};
  const tpl = tpls?.find((x) => x.id === media.motion?.template);
  const defs: Record<string, ParamDef> = {};
  for (const [k, v] of Object.entries(params)) defs[k] = tpl?.params[k] || { type: inferType(v), default: v };
  const keys = Object.keys(defs).filter((k) => !(media.motion?.template === "captions" && k === "phrases"));
  const set = (k: string, v: unknown) => rpc("motion.update", { mediaId: media.id, params: { [k]: v }, preview: false });
  const revert = (k: string) => (to: FieldValue) => {
    clearClaudeChange(`media:${media.id}`, `param:${k}`);
    let v: unknown = to;
    if (typeof to === "string" && (defs[k]?.type === "json" || typeof params[k] === "object")) {
      try {
        v = JSON.parse(to);
      } catch {
        /* keep the string */
      }
    }
    void set(k, v);
  };
  const byGroup: Record<Group, string[]> = { text: [], colors: [], style: [], layout: [], data: [] };
  for (const k of keys) byGroup[groupOf(defs[k].type)].push(k);
  const title = media.motion?.template && tpl ? templateName(tpl) : t("sec.motion");

  return (
    <Section
      id="motion/params"
      title={title}
      icon="trackMotion"
      count={
        media.motion?.version ? (
          <span className="sd-sec-n" title={t("mo.version", { v: media.motion.version })}>
            v{media.motion.version}
          </span>
        ) : undefined
      }
    >
      <div className="sd-motion">
        {GROUPS.filter((g) => byGroup[g].length).map((g) => (
          <div key={g} className="sd-group" data-group={g}>
            <div className="sd-group-h">{t(`mo.group.${g}`)}</div>
            {g === "colors" ? (
              <div className="sd-colors-grid">
                {byGroup.colors.map((k) => {
                  const c = changes[`param:${k}`];
                  const labelOf = PARAM_LABEL.t(k as "text");
                  const label = labelOf !== k ? labelOf : k;
                  return (
                    <ColorField
                      key={k}
                      field={`param:${k}`}
                      label={label}
                      value={String(params[k] ?? "")}
                      onChange={(v) => void set(k, v)}
                      dot={c ? <ClaudeDot text={t("changed", { a: hexLabel(String(c.from)), b: hexLabel(String(c.to)) })} onRevert={() => revert(k)(c.from)} /> : undefined}
                    />
                  );
                })}
              </div>
            ) : (
              byGroup[g].map((k) => <Field key={k} name={k} def={defs[k]} value={params[k]} onChange={(v) => void set(k, v)} change={changes[`param:${k}`]} onRevert={revert(k)} />)
            )}
          </div>
        ))}
        {!keys.length && <div className="sd-hint">{t("mo.none")}</div>}
        <div className="row sd-row sd-row-plain" data-inspector-field="duration">
          <span className="lbl sd-lbl">
            {changes.duration && (
              <ClaudeDot
                text={t("changed", { a: String(changes.duration.from), b: String(changes.duration.to) })}
                onRevert={() => {
                  clearClaudeChange(`media:${media.id}`, "duration");
                  void rpc("motion.update", { mediaId: media.id, duration: Number(changes.duration.from), preview: false });
                }}
              />
            )}
            <span className="sd-lbl-text">{t("mo.length")}</span>
          </span>
          <span className="sd-ctl">
            <NumberField
              value={media.duration}
              min={0.1}
              max={600}
              step={0.1}
              decimals={2}
              dec={dec}
              unit={t("unit.s")}
              ariaLabel={t("mo.length")}
              onCommit={(n) => n > 0 && Math.abs(n - media.duration) > 1e-6 && void rpc("motion.update", { mediaId: media.id, duration: n, preview: false })}
            />
          </span>
          <span className="sd-reset" />
        </div>
        <div className="sd-motion-actions">
          <Button size="s" variant="ghost" icon="nest" className="sd-agent-btn" onClick={() => draftToBrain(t("mo.prompt", { name: clipName }))}>
            {t("mo.change")}
          </Button>
          <Button size="s" variant="ghost" icon="external" onClick={() => void window.gargona.showItem(media.path)} title={t("mo.codeHint")}>
            {t("mo.code")}
          </Button>
        </div>
      </div>
    </Section>
  );
}
