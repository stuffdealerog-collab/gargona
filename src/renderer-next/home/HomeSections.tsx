// Home sections (§5.3): new-project row (format and mode tiles), the featured «Продолжить» card,
// recovered projects, the «Освоиться» checklist, templates, Learn, the empty state and the drop
// overlay.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Mark } from "../brand";
import { fmt, useI18n } from "../i18n";
import { Icon, type IconName } from "../icons";
import { Button, Dialog, EmptyState, IconButton, Shortcut, cx } from "../ui";
import { mediaUrl } from "./api";
import { formatSpec, FORMATS, sizeText } from "./formats";
import { hm } from "./messages";
import { FormatGlyph, Poster } from "./Poster";
import { projectMeta, type CardHandlers } from "./ProjectGrid";
import { CHECKLIST, setHomeState, useHomeState, type ChecklistStep } from "./store";
import type { FormatId, LearnItem, ProjectCard, RecoveredCard, StartMode, TemplateItem } from "./types";

/** Mouse clicks anywhere on a card open it (the poster keeps pointer events for scrub); inner buttons and portalled menus do not. */
export function cardClick(fn: (el: HTMLElement) => void) {
  return (e: { currentTarget: HTMLElement; target: EventTarget }) => {
    const t = e.target as HTMLElement;
    if (!e.currentTarget.contains(t) || t.closest("button")) return;
    fn(e.currentTarget);
  };
}

export function SectionHead({ title, count, children, id }: { title: ReactNode; count?: number; children?: ReactNode; id?: string }) {
  return (
    <header className="gh-sec-head">
      <h2 id={id}>
        {title}
        {count !== undefined && <span className="gh-sec-count">{count}</span>}
      </h2>
      {children && <div className="gh-sec-tools">{children}</div>}
    </header>
  );
}

// ── new project row: format tiles + mode tiles ──

export function NewProjectRow({ onFormat, onMode }: { onFormat: (f: FormatId) => void; onMode: (m: StartMode) => void }) {
  const { t } = useI18n();
  const tm = hm.useT();
  const modes: { id: StartMode; icon: IconName; title: string; desc: string; agent?: boolean }[] = [
    { id: "idea", icon: "ink", title: t("mode.idea"), desc: tm("mode.idea.d"), agent: true },
    { id: "ref", icon: "dossier", title: t("mode.ref"), desc: tm("mode.ref.d"), agent: true },
    { id: "files", icon: "upload", title: t("mode.files"), desc: tm("mode.files.d") },
  ];
  return (
    <section className="gh-sec" aria-labelledby="gh-new-h">
      <SectionHead title={t("home.newProject")} id="gh-new-h">
        <span className="gh-hint">
          <Shortcut combo="Ctrl+N" />
        </span>
      </SectionHead>
      <div className="gh-new">
        <div className="gh-formats" role="group" aria-label={t("np.format")}>
          {FORMATS.map((f) => (
            <button key={f.id} type="button" className="gh-fmt" onClick={() => onFormat(f.id)} aria-label={tm("fmt.aria", { ratio: f.id, platforms: t(f.platforms) })}>
              <span className="gh-fmt-art">
                <FormatGlyph format={f.id} box={46} />
              </span>
              <span className="gh-fmt-ratio">
                <span>{f.id}</span>
                <span>{sizeText(f.width, f.height)}</span>
              </span>
              <span className="gh-fmt-name">{t(f.platforms)}</span>
            </button>
          ))}
        </div>
        <div className="gh-modes">
          {modes.map((m) => (
            <button key={m.id} type="button" className="gh-mode" data-agent={m.agent || undefined} onClick={() => onMode(m.id)}>
              <span className="gh-mode-icon">
                <Icon name={m.icon} size={18} />
              </span>
              <span className="gh-mode-title">{m.title}</span>
              <span className="gh-mode-desc">{m.desc}</span>
              <Icon name="arrowRight" size={16} className="gh-mode-go" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── featured «Продолжить» card (hero right): last project with the ambient glow of its poster ──

export function FeaturedCard({ p, handlers }: { p: ProjectCard; handlers: CardHandlers }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const [share, setShare] = useState<number | null>(null);
  const src = mediaUrl(p.thumb, p.modifiedAt);
  const status = p.claude
    ? p.claude.label + (p.claude.progress !== undefined ? ` · ${fmt.formatPercent(lang, Math.round(p.claude.progress * 100))}` : "")
    : p.claudeUnread
      ? tm("feat.claudeUnread", { n: p.claudeUnread })
      : p.openNotes
        ? tm("feat.openNotes", { n: p.openNotes })
        : tm("feat.calm");
  const tone = p.claude || p.claudeUnread ? "agent" : p.openNotes ? "note" : undefined;
  return (
    <div className="gh-feature">
      {src && <img className="gh-feature-glow" src={src} alt="" aria-hidden="true" />}
      <div className="gh-feature-label">
        <span>{t("home.continue")}</span>
        <span className="gh-feature-kbd">
          <Shortcut combo="Ctrl+Shift+O" />
        </span>
      </div>
      <article
        className="gh-card gh-feature-card"
        data-agent={p.claude ? "" : undefined}
        onClick={cardClick((el) => handlers.onOpen(p, el.querySelector(".gh-poster-frame")?.getBoundingClientRect()))}
      >
        <Poster src={src} aspect={p.width / Math.max(1, p.height)} scrub={mediaUrl(p.scrub, p.modifiedAt)} onScrub={setShare}>
          <span className="g-tile-badge gh-dur" data-scrubbing={share !== null || undefined}>
            {fmt.formatTimeHuman(lang, share === null ? p.duration : p.duration * share, false)}
          </span>
          <span className="gh-feature-play on-footage" aria-hidden="true">
            <Icon name="play" size={18} />
          </span>
          {p.claude && <span className="gh-hatch" aria-hidden="true" />}
        </Poster>
        <div className="gh-card-text">
          <h3 className="gh-card-name" title={p.name}>{p.name}</h3>
          <p className="gh-card-meta">{projectMeta(p, lang)}</p>
          <p className="gh-feature-status" data-tone={tone}>
            {tone === "agent" ? <Mark size={14} tone="agent" /> : tone === "note" ? <Icon name="notePin" size={14} /> : <Icon name="check" size={14} />}
            <span>{status}</span>
          </p>
        </div>
        <button
          type="button"
          className="gh-card-hit"
          aria-label={tm("proj.open", { name: p.name })}
          onClick={(e) => handlers.onOpen(p, (e.currentTarget.parentElement?.querySelector(".gh-poster-frame") as HTMLElement | null)?.getBoundingClientRect())}
        />
      </article>
    </div>
  );
}

// ── recovered (never-saved) projects ──

export function RecoveredStrip({ items, onRestore, onDiscard }: { items: RecoveredCard[]; onRestore: (r: RecoveredCard) => void; onDiscard: (r: RecoveredCard) => void }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const [ask, setAsk] = useState<RecoveredCard | null>(null);
  return (
    <section className="gh-rec" aria-labelledby="gh-rec-h">
      <div className="gh-rec-head">
        <span className="gh-rec-icon">
          <Icon name="checkpoint" size={18} />
        </span>
        <div>
          <h2 id="gh-rec-h">{tm("rec.title")}</h2>
          <p>{tm("rec.sub")}</p>
        </div>
      </div>
      <ul className="gh-rec-list">
        {items.map((r) => (
          <li key={r.id} className="gh-rec-item">
            <span className="gh-rec-thumb">
              <Poster src={mediaUrl(r.thumb, r.modifiedAt)} aspect={16 / 9} hoverMotion="none" />
            </span>
            <span className="gh-rec-text">
              <b title={r.name}>{r.name}</b>
              <small>
                {fmt.formatRelative(lang, r.modifiedAt)} · {fmt.formatTimeHuman(lang, r.duration, false)}
              </small>
            </span>
            <span className="gh-rec-actions">
              <Button size="s" onClick={() => onRestore(r)}>
                {tm("rec.restore")}
              </Button>
              <IconButton icon="trash" size="s" label={tm("rec.discard")} onClick={() => setAsk(r)} />
            </span>
          </li>
        ))}
      </ul>
      <Dialog
        open={!!ask}
        onClose={() => setAsk(null)}
        title={ask ? tm("rec.confirm", { name: ask.name }) : ""}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button onClick={() => setAsk(null)}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (ask) onDiscard(ask);
                setAsk(null);
              }}
            >
              {t("common.delete")}
            </Button>
          </>
        }
      >
        {tm("rec.confirm.body")}
      </Dialog>
    </section>
  );
}

// ── «Освоиться» checklist ──

const STEP_KBD: Partial<Record<ChecklistStep, string>> = { create: "Ctrl+N", ask: "Ctrl+Enter", note: "N", export: "Ctrl+E" };

export function Checklist({ onStep }: { onStep: (s: ChecklistStep) => void }) {
  const { t } = useI18n();
  const tm = hm.useT();
  const s = useHomeState();
  if (s.checklist.hidden) return null;
  const done = s.checklist.done;
  if (done.length >= CHECKLIST.length) return null;
  const next = CHECKLIST.find((c) => !done.includes(c)) ?? "create";
  const label: Record<ChecklistStep, string> = { create: tm("chk.create"), import: tm("chk.import"), ask: tm("chk.ask"), note: tm("chk.note"), export: tm("chk.export") };
  return (
    <section className="gh-check" aria-labelledby="gh-check-h">
      <div className="gh-check-lead">
        <h2 id="gh-check-h">{t("home.getstarted")}</h2>
        <span className="gh-check-count">{tm("chk.progress", { done: done.length, total: CHECKLIST.length })}</span>
      </div>
      <ol className="gh-check-steps">
        {CHECKLIST.map((c, i) => {
          const isDone = done.includes(c);
          const isNext = c === next;
          return (
            <li key={c} className="gh-check-step" data-done={isDone || undefined} data-next={isNext || undefined} title={label[c]}>
              <span className="gh-check-dot">{isDone ? <Icon name="check" size={12} strokeWidth={2.4} /> : i + 1}</span>
              <span className="gh-check-label">{label[c]}</span>
              {isNext && STEP_KBD[c] && <Shortcut combo={STEP_KBD[c]!} />}
            </li>
          );
        })}
      </ol>
      <div className="gh-check-actions">
        <Button size="s" onClick={() => onStep(next)}>
          {tm("chk.show")}
        </Button>
        <IconButton icon="close" size="s" label={tm("chk.hide")} onClick={() => setHomeState((st) => ({ checklist: { ...st.checklist, hidden: true } }))} />
      </div>
    </section>
  );
}

// ── templates ──

/** Horizontal strip scrolling by a page with ‹ › buttons (shown only when it overflows). */
function useStrip() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [edge, setEdge] = useState({ prev: false, next: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdge({ prev: el.scrollLeft > 4, next: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [update]);
  const page = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.75 });
  return { ref, edge, page };
}

function StripNav({ s }: { s: ReturnType<typeof useStrip> }) {
  const tm = hm.useT();
  if (!s.edge.prev && !s.edge.next) return null;
  return (
    <span className="gh-strip-nav">
      <IconButton icon="chevronLeft" size="s" label={tm("strip.prev")} disabled={!s.edge.prev} onClick={() => s.page(-1)} />
      <IconButton icon="chevronRight" size="s" label={tm("strip.next")} disabled={!s.edge.next} onClick={() => s.page(1)} />
    </span>
  );
}

export function TemplatesRow({ items, onPick, onAll }: { items: TemplateItem[]; onPick: (tpl: TemplateItem) => void; onAll: () => void }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const strip = useStrip();
  return (
    <section className="gh-sec" aria-labelledby="gh-tpl-h" id="gh-templates">
      <SectionHead title={t("home.templates")} id="gh-tpl-h">
        <Button variant="ghost" size="s" iconEnd="arrowRight" onClick={onAll}>
          {t("home.templates.all")}
        </Button>
        <StripNav s={strip} />
      </SectionHead>
      <div className="gh-strip" role="list" ref={strip.ref}>
        {items.map((tpl) => {
          const f = formatSpec(tpl.format);
          return (
            <article key={tpl.id} className="gh-card gh-tpl" role="listitem" onClick={cardClick(() => onPick(tpl))}>
              <Poster src={mediaUrl(tpl.poster)} aspect={tpl.posterAspect ?? f.ratio} loop={mediaUrl(tpl.loop)} hoverMotion="drift">
                {tpl.badge && (
                  <span className="gh-card-tl on-footage">
                    <span className="gh-glass-pill">{tpl.badge === "new" ? t("common.new") : t("common.popular")}</span>
                  </span>
                )}
                <span className="g-tile-badge gh-dur">{fmt.formatTimeHuman(lang, tpl.duration, false)}</span>
              </Poster>
              <div className="gh-card-text">
                <h3 className="gh-card-name">{tpl.name}</h3>
                <p className="gh-card-meta">
                  {tpl.format} · {t(f.platforms)}
                </p>
              </div>
              <button type="button" className="gh-card-hit" aria-label={tm("tpl.use", { name: tpl.name })} onClick={() => onPick(tpl)} />
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ── learn ──

export function LearnRow({ items, version, onOpen, onWhatsNew, onChannel }: { items: LearnItem[]; version?: string; onOpen: (l: LearnItem) => void; onWhatsNew: () => void; onChannel: () => void }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  return (
    <section className="gh-sec" aria-labelledby="gh-learn-h" id="gh-learn">
      <SectionHead title={t("home.learn")} id="gh-learn-h">
        <Button variant="ghost" size="s" icon="telegram" onClick={onChannel}>
          {t("brand.channel.tg")}
        </Button>
        {version && (
          <Button variant="ghost" size="s" iconEnd="arrowRight" onClick={onWhatsNew}>
            {tm("learn.whatsnew", { v: version })}
          </Button>
        )}
      </SectionHead>
      <div className="gh-strip gh-strip-learn" role="list">
        {items.map((l) => (
          <article key={l.id} className="gh-card gh-learn" role="listitem" onClick={cardClick(() => onOpen(l))}>
            <Poster src={mediaUrl(l.poster)} aspect={16 / 9} hoverMotion="drift">
              <span className="gh-learn-play on-footage" aria-hidden="true">
                <Icon name="play" size={16} />
              </span>
              <span className="g-tile-badge gh-dur">{fmt.withUnit(lang, l.minutes, t("unit.min"), 0)}</span>
              {l.progress !== undefined && l.progress > 0 && (
                <span className="gh-learn-progress" style={{ ["--pv" as string]: String(l.progress) }} aria-hidden="true">
                  <i />
                </span>
              )}
            </Poster>
            <div className="gh-card-text">
              <h3 className="gh-card-name gh-two-lines">{l.title}</h3>
              {l.progress !== undefined && l.progress > 0 && <p className="gh-card-meta">{tm("learn.done", { p: fmt.formatPercent(lang, Math.round(l.progress * 100)) })}</p>}
            </div>
            <button type="button" className="gh-card-hit" aria-label={l.title} onClick={() => onOpen(l)} />
          </article>
        ))}
      </div>
    </section>
  );
}

// ── empty projects (no projects yet): the ghost frame that sells the product ──

/** First run: what Claude does here (hero right column while there are no projects). */
export function ValuesCard() {
  const tm = hm.useT();
  const values: { icon: IconName; text: string }[] = [
    { icon: "strike", text: tm("value.cut") },
    { icon: "ink", text: tm("value.idea") },
    { icon: "gaze", text: tm("value.look") },
    { icon: "dossier", text: tm("value.style") },
  ];
  return (
    <section className="gh-values" aria-labelledby="gh-values-h">
      <h2 id="gh-values-h">
        <Mark size={14} tone="agent" />
        {tm("value.title")}
      </h2>
      <ul>
        {values.map((v) => (
          <li key={v.icon}>
            <span className="gh-values-icon">
              <Icon name={v.icon} size={18} />
            </span>
            <span>{v.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Home › Референсы without an open project (§5.3): dossiers appear once Claude studies a channel. */
export function ReferencesPage({ onStudy }: { onStudy: () => void }) {
  const { t } = useI18n();
  const tm = hm.useT();
  return (
    <div className="gh-inner gh-inner-page">
      <header className="gh-page-head">
        <h1>{t("nav.references")}</h1>
      </header>
      <EmptyState
        icon="references"
        className="gh-refs-empty"
        title={tm("refs.empty.title")}
        text={tm("refs.empty.text")}
        actions={
          <Button size="l" icon="dossier" onClick={onStudy}>
            {tm("refs.study")}
          </Button>
        }
      />
    </div>
  );
}

export function EmptyProjects({ onExample, onImport }: { onExample: () => void; onImport: () => void }) {
  const { t } = useI18n();
  const tm = hm.useT();
  return (
    <div className="gh-empty">
      <div className="gh-empty-frame">
        <span className="gh-empty-corner" data-c="tl" />
        <span className="gh-empty-corner" data-c="tr" />
        <span className="gh-empty-corner" data-c="bl" />
        <span className="gh-empty-corner" data-c="br" />
        <Mark size={44} tone="muted" breathing eye />
        <h3>{tm("empty.title")}</h3>
        <p>{t("home.empty")}</p>
        <div className="gh-empty-actions">
          <Button size="l" icon="play" onClick={onExample}>
            {t("home.empty.example")}
          </Button>
          <Button size="l" variant="ghost" icon="upload" onClick={onImport}>
            {t("home.empty.import")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── drop overlay ──

export function DropOverlay({ show }: { show: boolean }) {
  const { t } = useI18n();
  const tm = hm.useT();
  return (
    <div className={cx("gh-dropzone")} data-show={show || undefined} aria-hidden={!show}>
      <div className="gh-dropzone-inner">
        <Icon name="upload" size={28} />
        <b>{t("home.drop")}</b>
        <small>{tm("drop.sub")}</small>
      </div>
    </div>
  );
}

