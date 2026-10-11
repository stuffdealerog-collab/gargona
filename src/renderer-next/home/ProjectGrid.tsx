// Project cards, list rows and the grid toolbar (§5.3 «Project cards»).
import { useMemo, useState, type MouseEvent as RMouseEvent } from "react";
import { fmt, useI18n, type Lang, type TFunction } from "../i18n";
import { Icon } from "../icons";
import { ContextMenu, Count, IconButton, MenuButton, Segmented, Select, Tooltip, cx, type MenuEntry } from "../ui";
import { mediaUrl } from "./api";
import { fold, formatLabel, formatOf, FORMATS } from "./formats";
import { hm } from "./messages";
import { Poster } from "./Poster";
import { isPinned, pinnedIn, setHomeState, togglePin, useHomeState, type CardSize, type SortKey } from "./store";
import type { ProjectCard } from "./types";

type HT = ReturnType<typeof hm.useT>;

export const CARD_W: Record<CardSize, number> = { s: 200, m: 260, l: 340 };

export interface CardHandlers {
  onOpen: (card: ProjectCard, posterRect?: DOMRect) => void;
  onForget: (card: ProjectCard) => void;
  onReveal: (card: ProjectCard) => void;
}

const lastTouched = (p: ProjectCard) => Math.max(p.openedAt ?? 0, p.modifiedAt);

export function sortProjects(list: readonly ProjectCard[], sort: SortKey, lang: Lang, pins: readonly string[]): ProjectCard[] {
  const coll = new Intl.Collator(lang === "uz" ? "uz-Latn" : lang, { sensitivity: "base", numeric: true });
  const order = (p: ProjectCard) => FORMATS.findIndex((f) => f.id === formatOf(p.width, p.height));
  const by: Record<SortKey, (a: ProjectCard, b: ProjectCard) => number> = {
    modified: (a, b) => lastTouched(b) - lastTouched(a),
    name: (a, b) => coll.compare(a.name, b.name),
    duration: (a, b) => b.duration - a.duration,
    format: (a, b) => order(a) - order(b) || lastTouched(b) - lastTouched(a),
  };
  const pinned = (p: ProjectCard) => !!p.pinned || pinnedIn(pins, p.path);
  return [...list].sort((a, b) => Number(pinned(b)) - Number(pinned(a)) || by[sort](a, b));
}

/** Name and brief matches for the hero search and the projects filter. */
export function matchProject(p: ProjectCard, q: string): { field: "name" | "brief"; excerpt?: string } | null {
  const fq = fold(q.trim());
  if (!fq) return null;
  if (fold(p.name).includes(fq)) return { field: "name" };
  if (p.brief) {
    const fb = fold(p.brief);
    const i = fb.indexOf(fq);
    if (i >= 0) {
      const start = Math.max(0, i - 14);
      const end = Math.min(p.brief.length, i + fq.length + 18);
      return { field: "brief", excerpt: (start > 0 ? "…" : "") + p.brief.slice(start, end).trim() + (end < p.brief.length ? "…" : "") };
    }
  }
  return null;
}

export function projectMeta(p: ProjectCard, lang: Lang): string {
  return [fmt.formatRelative(lang, lastTouched(p)), fmt.formatTimeHuman(lang, p.duration, false), formatLabel(p.width, p.height)].join(" · ");
}

export function projectMenu(p: ProjectCard, t: TFunction, tm: HT, h: CardHandlers, pinned: boolean): MenuEntry[] {
  return [
    { id: "open", label: t("common.open"), icon: "arrowUpRight", kbd: "Enter", onSelect: () => h.onOpen(p) },
    { id: "pin", label: pinned ? t("common.unpin") : t("common.pin"), icon: "pin", onSelect: () => togglePin(p.path) },
    { id: "reveal", label: t("common.showInFolder"), icon: "folder", onSelect: () => h.onReveal(p) },
    { type: "separator" },
    { id: "forget", label: tm("proj.forget"), icon: "eyeOff", onSelect: () => h.onForget(p) },
  ];
}

// ── card ──

export function ProjectCardView({ p, handlers, featured = false }: { p: ProjectCard; handlers: CardHandlers; featured?: boolean }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const home = useHomeState();
  const pinned = !!p.pinned || isPinned(p.path, home);
  const [share, setShare] = useState<number | null>(null);
  const items = projectMenu(p, t, tm, handlers, pinned);
  const src = mediaUrl(p.thumb, p.modifiedAt);
  const scrub = mediaUrl(p.scrub, p.modifiedAt);
  const aspect = p.width / Math.max(1, p.height);
  const open = (e: RMouseEvent<HTMLElement>) => {
    const poster = (e.currentTarget.closest(".gh-card") as HTMLElement | null)?.querySelector(".gh-poster-frame");
    handlers.onOpen(p, poster?.getBoundingClientRect());
  };
  const time = share === null ? p.duration : p.duration * share;
  return (
    <ContextMenu items={items} label={tm("proj.more", { name: p.name })}>
      <article
        className="gh-card"
        data-featured={featured || undefined}
        data-current={p.current || undefined}
        data-agent={p.claude ? "" : undefined}
        role="listitem"
        onClick={(e) => {
          if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest("button")) return;
          open(e);
        }}
      >
        <Poster src={src} aspect={aspect} scrub={scrub} onScrub={setShare}>
          <div className="gh-card-tl on-footage">
            {p.claude ? (
              <span className="gh-live">
                <i />
                <span>{p.claude.label}</span>
                {p.claude.progress !== undefined && <b>{fmt.formatPercent(lang, Math.round(p.claude.progress * 100))}</b>}
              </span>
            ) : p.current ? (
              <span className="gh-glass-pill">{tm("proj.current")}</span>
            ) : null}
          </div>
          <div className="gh-card-tr on-footage">
            <button
              type="button"
              className="gh-glass-btn gh-pin-btn"
              data-on={pinned || undefined}
              aria-pressed={pinned}
              aria-label={pinned ? t("common.unpin") : t("common.pin")}
              title={pinned ? t("common.unpin") : t("common.pin")}
              onClick={() => togglePin(p.path)}
            >
              <Icon name="star" size={14} active={pinned} />
            </button>
            <MenuButton items={items} label={tm("proj.more", { name: p.name })} align="end">
              <button type="button" className="gh-glass-btn" aria-label={tm("proj.more", { name: p.name })}>
                <Icon name="more" size={16} />
              </button>
            </MenuButton>
          </div>
          <div className="gh-card-bl">
            {!!p.claudeUnread && (
              <Tooltip label={tm("feat.claudeUnread", { n: p.claudeUnread })}>
                <Count tone="agent" aria-label={tm("feat.claudeUnread", { n: p.claudeUnread })}>{p.claudeUnread}</Count>
              </Tooltip>
            )}
            {!!p.openNotes && (
              <Tooltip label={tm("feat.openNotes", { n: p.openNotes })}>
                <Count tone="note" aria-label={tm("feat.openNotes", { n: p.openNotes })}>{p.openNotes}</Count>
              </Tooltip>
            )}
          </div>
          <span className="g-tile-badge gh-dur" data-scrubbing={share !== null || undefined}>
            {fmt.formatTimeHuman(lang, time, false)}
          </span>
          {p.claude && <span className="gh-hatch" aria-hidden="true" />}
        </Poster>
        <div className="gh-card-text">
          <h3 className="gh-card-name" title={p.name}>{p.name}</h3>
          <p className="gh-card-meta">{projectMeta(p, lang)}</p>
        </div>
        <button type="button" className="gh-card-hit" aria-label={tm("proj.open", { name: p.name })} onClick={open} />
      </article>
    </ContextMenu>
  );
}

// ── list row ──

export function ProjectRow({ p, handlers }: { p: ProjectCard; handlers: CardHandlers }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const home = useHomeState();
  const pinned = !!p.pinned || isPinned(p.path, home);
  const items = projectMenu(p, t, tm, handlers, pinned);
  return (
    <ContextMenu items={items} label={tm("proj.more", { name: p.name })}>
      <div
        className="gh-row"
        role="row"
        data-current={p.current || undefined}
        onClick={(e) => {
          if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest("button")) return;
          handlers.onOpen(p);
        }}
      >
        <span className="gh-row-thumb" role="cell">
          <Poster src={mediaUrl(p.thumb, p.modifiedAt)} aspect={p.width / Math.max(1, p.height)} hoverMotion="none" />
        </span>
        <span className="gh-row-name" role="cell">
          <b>
            {pinned && <Icon name="star" size={12} active className="gh-pin-mark" label={tm("proj.pinned")} />}
            {p.name}
            {p.current && <span className="g-pill" data-tone="solid">{tm("proj.current")}</span>}
            {p.claude && <span className="g-pill" data-tone="agent">{p.claude.label}</span>}
          </b>
          {p.brief && <small>{p.brief}</small>}
        </span>
        <span className="gh-row-cell" role="cell">{formatLabel(p.width, p.height)}</span>
        <span className="gh-row-cell g-num" role="cell">{fmt.formatTimeHuman(lang, p.duration, false)}</span>
        <span className="gh-row-cell g-num" role="cell">{p.clips}</span>
        <span className="gh-row-cell" role="cell">{fmt.formatRelative(lang, lastTouched(p))}</span>
        <span className="gh-row-act" role="cell">
          {!!p.claudeUnread && <Count tone="agent">{p.claudeUnread}</Count>}
          {!!p.openNotes && <Count tone="note">{p.openNotes}</Count>}
          <MenuButton items={items} label={tm("proj.more", { name: p.name })} align="end">
            <button type="button" className="g-iconbtn" data-size="s" aria-label={tm("proj.more", { name: p.name })}>
              <Icon name="more" size={16} />
            </button>
          </MenuButton>
        </span>
        <button type="button" className="gh-card-hit" aria-label={tm("proj.open", { name: p.name })} onClick={() => handlers.onOpen(p)} />
      </div>
    </ContextMenu>
  );
}

// ── toolbar ──

export function ProjectsToolbar({ filter, onFilter }: { filter?: string; onFilter?: (q: string) => void }) {
  const { t } = useI18n();
  const tm = hm.useT();
  const s = useHomeState();
  return (
    <div className="gh-toolbar">
      {onFilter && (
        <label className="g-inputbox gh-filter" data-size="s">
          <Icon name="search" size={14} />
          <input value={filter ?? ""} onChange={(e) => onFilter(e.target.value)} placeholder={tm("proj.filter")} aria-label={tm("proj.filter")} />
          {filter ? (
            <button type="button" className="g-iconbtn" aria-label={t("common.clear")} onClick={() => onFilter("")}>
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </label>
      )}
      <Select<SortKey>
        size="s"
        label={tm("proj.sort")}
        className="gh-sort"
        value={s.sort}
        onChange={(v) => setHomeState({ sort: v })}
        options={[
          { value: "modified", label: t("home.sort.modified") },
          { value: "name", label: t("home.sort.name") },
          { value: "duration", label: t("home.sort.duration") },
          { value: "format", label: t("home.sort.format") },
        ]}
      />
      {s.view === "grid" && (
        <Segmented<CardSize>
          label={tm("proj.size")}
          value={s.size}
          onChange={(v) => setHomeState({ size: v })}
          options={[
            { value: "s", label: "S", title: tm("proj.size.s") },
            { value: "m", label: "M", title: tm("proj.size.m") },
            { value: "l", label: "L", title: tm("proj.size.l") },
          ]}
          className="gh-size"
        />
      )}
      <Segmented<"grid" | "list">
        label={tm("proj.grid")}
        value={s.view}
        onChange={(v) => setHomeState({ view: v })}
        options={[
          { value: "grid", icon: "grid", title: tm("proj.grid") },
          { value: "list", icon: "list", title: tm("proj.list") },
        ]}
      />
    </div>
  );
}

// ── grid / list ──

export function ProjectCollection({
  projects, handlers, onNew, limit, emptyQuery,
}: {
  projects: readonly ProjectCard[];
  handlers: CardHandlers;
  onNew: () => void;
  /** Home shows the first N and a ghost «Новый проект» card */
  limit?: number;
  /** set when a filter produced nothing */
  emptyQuery?: string;
}) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const s = useHomeState();
  const list = useMemo(() => sortProjects(projects, s.sort, lang, s.pins), [projects, s.sort, lang, s.pins]);
  const shown = limit ? list.slice(0, limit) : list;
  if (emptyQuery !== undefined && !list.length)
    return (
      <div className="gh-nomatch">
        <Icon name="search" size={20} />
        <span>{tm("proj.none", { q: emptyQuery })}</span>
      </div>
    );
  if (s.view === "list")
    return (
      <div className="gh-list" role="table" aria-label={t("nav.projects")}>
        <div className="gh-row gh-row-head" role="row">
          <span role="columnheader" />
          <span role="columnheader">{t("home.sort.name")}</span>
          <span role="columnheader">{t("home.sort.format")}</span>
          <span role="columnheader">{t("home.sort.duration")}</span>
          <span role="columnheader">{tm("proj.clips")}</span>
          <span role="columnheader">{t("home.sort.modified")}</span>
          <span role="columnheader" />
        </div>
        {shown.map((p) => (
          <ProjectRow key={p.path} p={p} handlers={handlers} />
        ))}
      </div>
    );
  return (
    <div
      className="gh-grid"
      role="list"
      style={{ ["--card-w" as string]: `${CARD_W[s.size]}px` }}
      title={tm("proj.newHint")}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onNew();
      }}
    >
      {shown.map((p) => (
        <ProjectCardView key={p.path} p={p} handlers={handlers} />
      ))}
      <button type="button" className={cx("gh-ghost")} onClick={onNew} role="listitem">
        <span className="gh-ghost-frame">
          <Icon name="plus" size={20} />
        </span>
        <span className="gh-ghost-label">{t("home.newProject")}</span>
      </button>
    </div>
  );
}
