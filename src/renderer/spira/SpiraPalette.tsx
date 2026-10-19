// The palette of Узлы (sprint 5a; note 15 §16.5): every card of spira.catalog grouped by kind — Входы;
// Генерация (Картинка, Видео, Голос, Музыка, Звук, 3D); Правка; Моушн; Claude; Головы; Управление;
// Выход — with a search by words («workflow», «нода», «рецепт» match every card, note 19 §1). A model card
// shows its name, variant, price line («оптом $X · у нас N кр.») and flags (не проверено · только
// локально · уходит DD.MM). A click or Enter adds the Узел to the canvas, a pull drops it where it lands
// (the person's hand: no motion).
import { useMemo, useState, type PointerEvent as RPointerEvent } from "react";
import { Button, TextField } from "../../renderer-next";
import type { NodeCard } from "./api";
import { cardFlags, cardName, cardVariant, groupCards, priceText, searchCards, type PaletteGroup } from "./catalog";
import { NODE_W } from "./graph";
import { addNode, loadCatalog, useSpira } from "./spira-store";
import { sm } from "./spira.messages";

/** A card dragged out of the palette was dropped (its click must not add a second Узел). */
let dropped = false;

/**
 * A card pulled onto the canvas (the person's hand, Т0): a plain label follows the pointer, nothing animates;
 * the drop adds the Узел where it landed. A press without a pull is a click (the Узел goes right of the rest).
 */
function pullCard(e: RPointerEvent<HTMLButtonElement>, card: NodeCard, name: string): void {
  if (e.button !== 0 || card.unavailable) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let ghost: HTMLDivElement | null = null;
  const end = () => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    ghost?.remove();
  };
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      ghost = document.createElement("div");
      ghost.className = "sp-ghost";
      ghost.textContent = name;
      document.body.appendChild(ghost);
    }
    ghost.style.transform = `translate(${Math.round(ev.clientX + 10)}px, ${Math.round(ev.clientY + 10)}px)`;
  };
  const up = (ev: PointerEvent) => {
    const pulled = !!ghost;
    end();
    if (!pulled) return;
    dropped = true;
    window.setTimeout(() => (dropped = false), 0);
    const inner = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest("[data-spira-canvas]")?.querySelector<HTMLElement>(".sp-canvas-inner");
    if (!inner) return;
    const r = inner.getBoundingClientRect();
    addNode(card, { x: Math.max(0, ev.clientX - r.left - NODE_W / 2), y: Math.max(0, ev.clientY - r.top - 16) });
  };
  const cancel = () => end();
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
}

function Card({ card }: { card: NodeCard }) {
  const t = sm.useT();
  const name = cardName(t, card);
  const flags = cardFlags(t, card);
  const variant = cardVariant(t, card);
  return (
    <button
      type="button"
      className="sp-card"
      data-spira-card=""
      data-paid={card.paid || undefined}
      data-off={card.unavailable || undefined}
      aria-disabled={card.unavailable || undefined}
      aria-label={t("palette.add", { name })}
      title={card.unavailable ? card.reason : undefined}
      onPointerDown={(e) => pullCard(e, card, name)}
      onClick={() => {
        if (!dropped) addNode(card);
      }}
    >
      <span className="sp-card-name">{name}</span>
      {variant && <span className="sp-card-variant">{variant}</span>}
      <span className="sp-card-price g-num" data-spira-price="">
        {priceText(t, card)}
      </span>
      {flags.length > 0 && (
        <span className="sp-card-flags">
          {flags.map((f) => (
            <span key={f.id} className="sp-flag" data-flag={f.id}>
              {f.text}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

function Group({ g }: { g: PaletteGroup }) {
  const t = sm.useT();
  return (
    <section className="sp-group" data-spira-group={g.id} aria-label={t(`g.${g.id}` as "g.input")}>
      <h3 className="sp-group-title">{t(`g.${g.id}` as "g.input")}</h3>
      {g.cards.map((c, i) => (
        <Card key={`${c.type}:${c.model ?? ""}:${i}`} card={c} />
      ))}
      {g.kinds?.map((k) => (
        <div key={k.kind} className="sp-kind" data-spira-kind={k.kind}>
          <h4 className="sp-kind-title">{t(`k.${k.kind}` as "k.image")}</h4>
          {k.cards.map((c, i) => (
            <Card key={`${c.type}:${c.model ?? ""}:${i}`} card={c} />
          ))}
        </div>
      ))}
    </section>
  );
}

export function SpiraPalette() {
  const t = sm.useT();
  const catalog = useSpira((s) => s.catalog);
  const st = useSpira((s) => s.catalogState);
  const waiting = useSpira((s) => s.catalogWaiting);
  const [q, setQ] = useState("");
  const groups = useMemo(() => groupCards(searchCards(t, catalog, q)), [t, catalog, q]);
  return (
    <aside className="sp-palette" aria-label={t("palette.title")} data-spira-palette="">
      <div className="sp-pane-head">
        <h2 className="sp-pane-title">{t("palette.title")}</h2>
      </div>
      <div className="sp-palette-search">
        <TextField size="s" icon="search" value={q} placeholder={t("palette.search")} aria-label={t("palette.search")} onChange={(e) => setQ(e.target.value)} onClear={q ? () => setQ("") : undefined}
          clearLabel={t("close")}
          data-spira-search=""
          // Esc with words in the field clears them first; an empty field lets Esc close the window
          onKeyDown={(e) => {
            if (e.key === "Escape" && q) {
              e.preventDefault();
              setQ("");
            }
          }}
        />
      </div>
      <div className="sp-palette-list">
        {st === "loading" && !catalog.length && <p className="sp-quiet">{t("palette.loading")}</p>}
        {(st === "failed" || st === "unavailable") && (
          <div className="sp-quiet" role="alert">
            <p>{st === "unavailable" ? t("list.unavailable") : t("palette.error")}</p>
            {st === "failed" && (
              <Button size="s" onClick={() => void loadCatalog(true)}>
                {t("list.retry")}
              </Button>
            )}
          </div>
        )}
        {waiting && !q && (
          <p className="sp-quiet" data-spira-palette-waiting="">
            {t("palette.waiting")}
          </p>
        )}
        {st === "ready" && !groups.length && <p className="sp-quiet">{t("palette.nothing")}</p>}
        {groups.map((g) => (
          <Group key={g.id} g={g} />
        ))}
      </div>
    </aside>
  );
}
