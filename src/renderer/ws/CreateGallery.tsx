// Create gallery (DESIGN §5.10): the side island's «Создать» tab, and the body of the toolbar Create
// menu. A Claude prompt on top, categories (Титры · Плашки · Данные · Переходы · Субтитры ·
// Сгенерировать), 16:9 template cards with posters at rest and 2 s loops on hover, «Вставить» at the
// playhead and «Спросить Claude» for a variation in the project's style; generation cards driven by
// the connected heads (available → a prompt for that head, missing → «Подключить ▸»).
import { useMemo, useRef, useState } from "react";
import { Button, Chip, Icon, IconButton, SendButton, isReducedMotion, useLang, fmt, type IconName } from "../../renderer-next";
import { askClaude } from "../components/CommandStrip";
import { draftToBrain, useStore, type HeadInfo } from "../store";
import { m } from "./side.messages";
import { showClaudeTab } from "./side-state";
import { TPL_CATEGORIES, byOrder, categoryOf, endTemplateDrag, insertTemplate, startTemplateDrag, templateHint, templateName, thumbUrl, useTemplates, type Tpl, type TplCategory } from "./side-templates";
import "./side.css";

type Cat = "all" | TplCategory | "generate";

const CAT_ICON: Record<TplCategory, IconName> = { titles: "type", plates: "user", data: "sort", transitions: "compare", captions: "captions" };

// ───────────────────────── generation cards ─────────────────────────

type GenId = "image" | "video" | "voice" | "music" | "sfx" | "3d";
interface GenDef {
  id: GenId;
  icon: IconName;
  /** head kinds that make this */
  kinds: string[];
  /** heads of another kind whose role says they make this (ElevenLabs makes music and SFX) */
  role?: RegExp;
  eta: { min?: number; sec?: number };
}

const GEN: GenDef[] = [
  { id: "image", icon: "headImage", kinds: ["image"], eta: { min: 1 } },
  { id: "video", icon: "headVideo", kinds: ["video"], eta: { min: 2 } },
  { id: "voice", icon: "headVoice", kinds: ["voice"], eta: { sec: 30 } },
  { id: "music", icon: "headMusic", kinds: ["music"], role: /music/i, eta: { min: 1 } },
  { id: "sfx", icon: "headSounds", kinds: [], role: /sound effects|sfx/i, eta: { sec: 20 } },
  { id: "3d", icon: "head3d", kinds: ["3d"], eta: { min: 2 } },
];

type Head = HeadInfo & { kind?: string; blurb?: string; creative?: boolean };
const READY = new Set(["ready", "connected", "configured"]);

function headFor(def: GenDef, heads: Head[]): { head: Head | null; state: "ready" | "signin" | "missing" } {
  const fits = heads.filter((h) => h.source !== "built-in" && ((h.kind && def.kinds.includes(h.kind)) || (def.role && def.role.test(h.role || ""))));
  const ready = fits.find((h) => READY.has(h.status));
  if (ready) return { head: ready, state: "ready" };
  const signin = fits.find((h) => h.status === "needs-auth");
  if (signin) return { head: signin, state: "signin" };
  return { head: fits[0] || null, state: "missing" };
}

/** What a head costs, as far as Gargona knows: credits for paid generators, «по подписке», or free and local. */
function costLine(def: GenDef, head: Head | null, t: ReturnType<typeof m.useT>): string {
  const eta = def.eta.min ? t("cost.min", { n: def.eta.min }) : t("cost.sec", { n: def.eta.sec || 30 });
  const label = head?.label || "";
  if (/blender|fl studio|comfy|godot/i.test(label)) return `${t("cg.free")} · ${eta}`;
  if (/higgsfield|ai video/i.test(label)) return `${t("cost.credits", { a: 15, b: 90 })} · ${eta}`;
  if (/tripo/i.test(label)) return `${t("cost.credits", { a: 20, b: 40 })} · ${eta}`;
  return `${t("cost.sub")} · ${eta}`;
}

function GenCard({ def, heads, prompt, onDone }: { def: GenDef; heads: Head[]; prompt: string; onDone?: () => void }) {
  const t = m.useT();
  const { head, state } = headFor(def, heads);
  const title = t(`gen.${def.id}` as "gen.image");
  const outcome = t(`gen.${def.id}.out` as "gen.image.out");
  const ask = () => {
    const prefix = t(`gp.${def.id}` as "gp.image", { head: head?.label || title });
    onDone?.();
    if (prompt.trim()) void askClaude(prefix + prompt.trim());
    else draftToBrain(prefix);
  };
  // Головы live in the Claude island: a drawer when the window keeps that island a rail
  const connect = () => {
    onDone?.();
    showClaudeTab("heads");
  };
  const available = state === "ready";
  return (
    <div className="sd-cg-card" data-gen={def.id} data-state={state} role="group" aria-label={`${outcome} · ${title}`}>
      <div className="sd-cg-art" data-presence-ring="">
        <span className="sd-cg-glyph" aria-hidden="true">
          <Icon name={def.icon} size={28} />
        </span>
        {!available && (
          <span className="sd-cg-state" data-tone={state === "signin" ? "warn" : undefined}>
            <i aria-hidden="true" />
            {state === "signin" ? t("cg.state.signin") : t("cg.state.missing")}
          </span>
        )}
        <span className="g-tile-type on-footage" aria-hidden="true">
          <Icon name={def.icon} size={14} />
        </span>
        {available && (
          <div className="sd-cg-actions on-footage">
            <Button size="s" icon="nest" className="sd-cg-askbtn" onClick={ask}>
              {t("ask")}
            </Button>
          </div>
        )}
      </div>
      <div className="sd-cg-meta">
        <span className="sd-cg-name">{outcome}</span>
        <span className="sd-cg-sub">
          {head ? (
            <span className="sd-cg-via">
              <Icon name={def.icon} size={12} />
              {t("cg.via", { head: head.label })}
            </span>
          ) : (
            <span className="sd-cg-via">{title}</span>
          )}
        </span>
        {available ? (
          <span className="sd-cg-cost">{costLine(def, head, t)}</span>
        ) : (
          <button type="button" className="sd-cg-connect" onClick={connect} title={t("cg.connectHint")}>
            {state === "signin" ? t("cg.signin") : t("cg.connect")}
            <Icon name="chevronRight" size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── template cards ─────────────────────────

function TemplateCard({ t: tpl, onDone }: { t: Tpl; onDone?: () => void }) {
  const t = m.useT();
  const lang = useLang();
  const [poster, setPoster] = useState<"loading" | "ok" | "error">("loading");
  const [hover, setHover] = useState(false);
  const [loop, setLoop] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = templateName(tpl);
  const captions = tpl.id === "captions";
  const enter = () => !isReducedMotion() && setHover(true);
  const leave = () => {
    setHover(false);
    setLoop(false);
  };
  const insert = async () => {
    if (busy) return;
    setBusy(true);
    onDone?.();
    await insertTemplate(tpl);
    setBusy(false);
  };
  const ask = () => {
    onDone?.();
    void askClaude(t("cg.askPrompt", { name }), `motion template id ${tpl.id}`);
  };
  const dur = fmt.withUnit(lang, tpl.duration, t("unit.s"), 1);
  return (
    <div
      className="sd-cg-card"
      data-template={tpl.id}
      role="group"
      aria-label={name}
      title={templateHint(tpl)}
      draggable={!captions}
      onDragStart={(e) => startTemplateDrag(e, tpl)}
      onDragEnd={endTemplateDrag}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onFocus={enter}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && leave()}
      onDoubleClick={insert}
    >
      <div className="sd-cg-art g-tile" data-presence-ring="" data-busy={busy || undefined}>
        <img src={thumbUrl(tpl.id, "jpg")} alt="" draggable={false} onLoad={() => setPoster("ok")} onError={() => setPoster("error")} style={{ opacity: poster === "ok" ? undefined : 0 }} />
        {hover && poster === "ok" && <video src={thumbUrl(tpl.id, "mp4")} autoPlay muted loop playsInline onCanPlay={() => setLoop(true)} style={{ opacity: loop ? undefined : 0 }} />}
        {poster !== "ok" && (
          <span className="sd-cg-wait">{poster === "loading" ? <span className="sd-cg-wait-text">{t("cg.preparing")}</span> : <Icon name={CAT_ICON[categoryOf(tpl)]} size={24} />}</span>
        )}
        <span className="g-tile-type" aria-hidden="true">
          <Icon name={CAT_ICON[categoryOf(tpl)]} size={14} />
        </span>
        {!captions && <span className="g-tile-badge">{dur}</span>}
        {busy && (
          <span className="g-tile-progress sd-slit sd-cg-busy" aria-hidden="true">
            <i />
          </span>
        )}
        {tpl.transparent && !captions && (
          <span className="sd-cg-tag on-footage" title={t("cg.overlayHint")}>
            {t("cg.overlay")}
          </span>
        )}
        <div className="sd-cg-actions on-footage">
          <Button size="s" variant="primary" icon="plus" onClick={insert} disabled={busy} title={t("cg.insertHint")}>
            {t("cg.insert")}
          </Button>
          {!captions && <IconButton icon="nest" size="s" tone="agent" label={`${t("ask")} · ${t("cg.askHint")}`} className="sd-cg-ask" onClick={ask} />}
        </div>
      </div>
      <div className="sd-cg-meta">
        <span className="sd-cg-name">{name}</span>
        <span className="sd-cg-cost">{captions ? t("cg.captionsHint") : t("cg.free")}</span>
      </div>
    </div>
  );
}

// ───────────────────────── the gallery ─────────────────────────

export default function CreateGallery({ variant = "island", onDone }: { variant?: "island" | "popover"; onDone?: () => void }) {
  const t = m.useT();
  const tpls = useTemplates();
  const heads = useStore((s) => s.heads) as Head[];
  const [cat, setCat] = useState<Cat>("all");
  const [prompt, setPrompt] = useState("");
  const input = useRef<HTMLInputElement | null>(null);

  const byCat = useMemo(() => {
    const out: Record<TplCategory, Tpl[]> = { titles: [], plates: [], data: [], transitions: [], captions: [] };
    for (const x of [...(tpls || [])].sort(byOrder)) out[categoryOf(x)].push(x);
    return out;
  }, [tpls]);

  const send = () => {
    const q = prompt.trim();
    if (!q) return input.current?.focus();
    setPrompt("");
    onDone?.();
    void askClaude(q, "from the Create gallery: make it for this project and place the result at the playhead");
  };

  const cats: { v: Cat; label: string; n?: number }[] = [
    { v: "all", label: t("cat.all") },
    ...TPL_CATEGORIES.filter((c) => byCat[c].length).map((c) => ({ v: c as Cat, label: t(`cat.${c}` as "cat.titles"), n: byCat[c].length })),
    { v: "generate", label: t("cat.generate") },
  ];

  const sections = cat === "all" ? TPL_CATEGORIES.filter((c) => byCat[c].length) : cat === "generate" ? [] : [cat];

  return (
    <div className="sd-cg" data-variant={variant}>
      <div className="sd-cg-top">
        <form
          className="g-inputbox sd-cg-prompt"
          data-agent=""
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
        >
          <Icon name="nest" size={16} className="sd-cg-prompt-glyph" />
          <input ref={input} value={prompt} placeholder={t("cg.prompt")} aria-label={t("cg.prompt")} onChange={(e) => setPrompt(e.target.value)} />
          <SendButton type="submit" label={t("cg.send")} className="sd-cg-send" disabled={!prompt.trim()} />
        </form>
        <div className="sd-cg-cats" role="toolbar" aria-label={t("cg.cats")}>
          {cats.map((c) => (
            <Chip
              key={c.v}
              kind="filter"
              pressed={cat === c.v}
              onClick={(e) => {
                setCat(c.v);
                (e.currentTarget as HTMLElement).scrollIntoView({ block: "nearest", inline: "nearest" });
              }}
              data-cat={c.v}
            >
              {c.label}
            </Chip>
          ))}
        </div>
      </div>
      <div className="sd-cg-body" data-scroll="">
        {!tpls && cat !== "generate" && <div className="sd-cg-note">{t("cg.loading")}</div>}
        {tpls && !tpls.length && cat !== "generate" && <div className="sd-cg-note">{t("cg.noTemplates")}</div>}
        {sections.map((c) => (
          <section key={c} className="sd-cg-sec" aria-label={t(`cat.${c}` as "cat.titles")}>
            <h3 className="sd-cg-h">
              <Icon name={CAT_ICON[c]} size={14} />
              {t(`cat.${c}` as "cat.titles")}
            </h3>
            <div className="sd-cg-grid">
              {byCat[c].map((x) => (
                <TemplateCard key={x.id} t={x} onDone={onDone} />
              ))}
            </div>
          </section>
        ))}
        {(cat === "all" || cat === "generate") && (
          <section className="sd-cg-sec" aria-label={t("cg.gen")}>
            <h3 className="sd-cg-h">
              <Icon name="sparkle" size={14} />
              {t("cg.gen")}
            </h3>
            <div className="sd-cg-grid">
              {GEN.map((d) => (
                <GenCard key={d.id} def={d} heads={heads || []} prompt={prompt} onDone={onDone} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
