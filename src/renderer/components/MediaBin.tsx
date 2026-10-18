// Side island, top: tabs «Медиа | Создать» (DESIGN §5.5). Медиа = search, filters (Все / Видео /
// Аудио / Фото / Сгенерировано), grid ⇄ list, tiles with poster, kind glyph and duration that drag onto
// the timeline, a context menu (add at playhead, append, transcribe, ask Claude, reveal, remove).
// Создать = the Create gallery (§5.10). While a clip is selected the bin folds into a 56 px strip and
// the Inspector takes the column; deselecting restores it. Keyboard: one Tab stop for the files (roving
// tabindex), arrows move by column and row, Home / End, Enter adds at the playhead, Menu / Shift+F10
// opens the context menu.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { MediaItem } from "../../shared/types";
import { importMedia } from "../App";
import { keyOf } from "../keys";
import { askClaude, placeAtPlayhead } from "./CommandStrip";
import { Button, Count, Icon, IconButton, Segmented, Tabs, TextField, WaitElapsed, fmt, useLang, type IconName } from "../../renderer-next";
import { rpc, setState, toast, useStore } from "../store";
import CreateGallery from "../ws/CreateGallery";
import { AssetRelinkBanner } from "../ws/asset-relink";
import { BinMenu, type BinMenuItem } from "../ws/side-menu";
import { KeyGuard } from "../ws/side-fields";
import { byOrder, endTemplateDrag, insertTemplate, mediaName, startTemplateDrag, templateName, thumbUrl, useTemplates } from "../ws/side-templates";
import { defaultSpeechLanguage } from "../ws/local-prefs";
import { isGenerated, isTranscribing, setSideUi, setTranscribing, showClaudeTab, useGeneratedVersion, useSideUi, type SideTab } from "../ws/side-state";
import { m } from "../ws/side.messages";
import { fmtHuman } from "../ws/time";
import { PassportHost, openPassport } from "./PassportDialog";
import { pm } from "../ws/passport.messages";
import "../ws/side.css";

type Kind = "video" | "image" | "audio" | "motion";
type Filter = "all" | "video" | "audio" | "image" | "generated";
const kindOf = (x: MediaItem): Kind => (x.kind === "image" ? "image" : x.kind === "motion" ? "motion" : x.hasVideo ? "video" : "audio");
const KIND_ICON: Record<Kind, IconName> = { video: "trackVideo", image: "trackImage", audio: "trackAudio", motion: "trackMotion" };
const matches = (x: MediaItem, f: Filter) => f === "all" || (f === "generated" ? isGenerated(x) : f === "video" ? kindOf(x) === "video" : kindOf(x) === f);

/** The file's own loudness shape (from the waveform analysis), as RMS-like bars. */
function MiniWave({ peaks, n = 40 }: { peaks: number[]; n?: number }) {
  const bars = useMemo(() => {
    const step = peaks.length / n;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      let mx = 0;
      const s0 = Math.floor(i * step);
      const s1 = Math.min(peaks.length, Math.max(s0 + 1, Math.floor((i + 1) * step)));
      for (let j = s0; j < s1; j++) mx = Math.max(mx, peaks[j] || 0);
      out.push(mx);
    }
    return out;
  }, [peaks, n]);
  const top = Math.max(0.05, ...bars);
  return (
    <svg className="sd-wave" viewBox={`0 0 ${n * 3} 40`} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((b, i) => {
        const h = Math.max(2, (b / top) * 32);
        return <rect key={i} x={i * 3} y={20 - h / 2} width={2} height={h} rx={1} />;
      })}
    </svg>
  );
}

function useSubLine(): (x: MediaItem) => string {
  const t = m.useT();
  const lang = useLang();
  return (x) => {
    switch (kindOf(x)) {
      case "image":
        return t("sub.photo", { w: String(x.width), h: String(x.height) });
      case "motion":
        return x.motion?.transparent === false ? t("sub.motion") : t("sub.overlay");
      case "video": {
        const fps = x.fps ? fmt.formatNumber(lang, Math.round(x.fps * 100) / 100, { maximumFractionDigits: 2 }) : "";
        const base = fps ? t("sub.video", { w: String(x.width), h: String(x.height), fps }) : `${x.width}×${x.height}`;
        return x.hasAudio ? base : `${base} · ${t("sub.noSound")}`;
      }
      default:
        return t("sub.audio");
    }
  };
}

function Thumb({ x, small }: { x: MediaItem; small?: boolean }) {
  const a = useStore((s) => s.analysis[x.id]);
  const k = kindOf(x);
  const [tplFailed, setTplFailed] = useState(false);
  if (a?.thumbnail) return <img src={window.gargona.mediaUrl(a.thumbnail)} alt="" draggable={false} />;
  if (k === "audio" && a?.waveform?.length) return <MiniWave peaks={a.waveform} n={small ? 14 : 40} />;
  const glyph = (
    <span className="sd-thumb-glyph" aria-hidden="true">
      <Icon name={KIND_ICON[k]} size={small ? 14 : 22} />
    </span>
  );
  // a motion graphic whose own frames are still rendering shows its template's poster meanwhile
  const tpl = k === "motion" ? x.motion?.template : undefined;
  if (tpl && !tplFailed)
    return (
      <>
        {glyph}
        <img src={thumbUrl(tpl, "jpg")} alt="" draggable={false} onError={() => setTplFailed(true)} />
      </>
    );
  return glyph;
}

/** The strip of the Создать tab: small template posters (double-click inserts, drag onto the timeline). */
function TemplateStrip() {
  const t = m.useT();
  const tpls = useTemplates();
  return (
    <div className="sd-strip-list" role="list" aria-label={t("cg.motion")}>
      {[...(tpls || [])]
        .sort(byOrder)
        .filter((x) => x.id !== "captions")
        .map((x) => (
          <div
            key={x.id}
            role="listitem"
            className="sd-mini g-tile"
            data-presence-ring=""
            tabIndex={0}
            draggable
            title={`${templateName(x)} · ${t("cg.insertHint")}`}
            onDragStart={(e) => startTemplateDrag(e, x)}
            onDragEnd={endTemplateDrag}
            onDoubleClick={() => void insertTemplate(x)}
            onKeyDown={(e) => e.key === "Enter" && void insertTemplate(x)}
          >
            <img src={thumbUrl(x.id, "jpg")} alt="" draggable={false} />
            <span className="g-sr">{templateName(x)}</span>
          </div>
        ))}
    </div>
  );
}

export default function MediaBin({ collapsed = false, onToggle }: { collapsed?: boolean; onToggle?: () => void }) {
  const t = m.useT();
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const selected = useStore((s) => s.selectedMedia);
  const hasSelection = useStore((s) => s.selection.length > 0);
  const layout = useStore((s) => s.prefs.layout);
  const ui = useSideUi();
  const genVersion = useGeneratedVersion();
  const sub = useSubLine();
  // motion tiles made from a template show its name in the creator's language
  const tpls = useTemplates();
  const nameOf = (x: MediaItem) => mediaName(x, tpls);
  const [dragOver, setDragOver] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; focus?: boolean; from?: HTMLElement | null } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  /** the one tile in the Tab order (roving tabindex) */
  const [roving, setRoving] = useState<string | null>(null);

  // The context menu closes on Esc and on a press outside it (capture: before the editor sees the key).
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      const from = menu.from;
      setMenu(null);
      if (menu.focus) from?.focus({ preventScroll: true });
    };
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setMenu(null);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [menu]);

  // A selected clip folds the bin into a strip; selecting again after the creator unfolded it folds it again.
  const prevSel = useRef(hasSelection);
  useEffect(() => {
    if (hasSelection && !prevSel.current && ui.stripOff) setSideUi({ stripOff: false });
    prevSel.current = hasSelection;
  }, [hasSelection, ui.stripOff]);

  // The layout → tab rule (Создание opens the gallery, Монтаж goes back to the media) lives in
  // SideIsland (shell-islands.tsx), which stays mounted while Ревью / Моушн unmount this bin.

  // Ctrl+F finds a file while focus is in the side island.
  const fold = useRef({ collapsed, onToggle });
  fold.current = { collapsed, onToggle };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || keyOf(e) !== "f" || e.shiftKey || e.altKey) return;
      const root = rootRef.current;
      const side = root?.closest("[data-island], .ws-side, .side") || root;
      if (!side || !(document.activeElement && side.contains(document.activeElement))) return;
      e.preventDefault();
      const f = fold.current;
      if (f.collapsed && f.onToggle) f.onToggle();
      setSideUi({ tab: "media", stripOff: true });
      window.setTimeout(() => searchRef.current?.focus(), 0);
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const media = project?.media || [];
  // The workspace shell folds the bin itself (collapsed + onToggle); standalone, the bin folds on selection.
  const hostFolds = onToggle !== undefined;
  const strip = collapsed || (!hostFolds && hasSelection && !ui.stripOff && layout !== "create");
  const tab: SideTab = ui.tab;

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: media.length, video: 0, audio: 0, image: 0, generated: 0 };
    for (const x of media) {
      const k = kindOf(x);
      if (k === "video") c.video++;
      else if (k === "audio") c.audio++;
      else if (k === "image") c.image++;
      if (isGenerated(x)) c.generated++;
    }
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, genVersion]);
  const kinds = (["video", "audio", "image", "generated"] as Filter[]).filter((f) => counts[f] > 0);
  const showFilters = kinds.length > 1 || (kinds.length === 1 && counts[kinds[0]] < media.length);
  const active: Filter = filter === "all" || counts[filter] ? filter : "all";
  const list = media.filter((x) => matches(x, active) && (!q || `${x.name} ${nameOf(x)}`.toLowerCase().includes(q.toLowerCase())));

  // «Показать в медиа»: unfold, scroll the tile into view and focus it.
  useEffect(() => {
    if (!ui.reveal) return;
    if (collapsed && onToggle) onToggle();
    if (ui.tab !== "media") setSideUi({ tab: "media" });
    setFilter("all");
    setQ("");
    setState({ selectedMedia: ui.reveal.id });
    const id = ui.reveal.id;
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(id)}"]`);
      el?.scrollIntoView({ block: "nearest" });
      el?.focus({ preventScroll: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.reveal]);

  // «Открыть в боковой панели» from the toolbar menu: unfold the strip so the gallery shows.
  useEffect(() => {
    if (!ui.showCreate) return;
    if (collapsed && onToggle) onToggle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.showCreate]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [strip, tab, list.length, ui.view]);

  // At the playhead: on a free track, never over what is there. Otherwise: appended to the track.
  const addToTimeline = (mediaId: string, atPlayhead = false) => (atPlayhead ? placeAtPlayhead(mediaId) : rpc("timeline.addClip", { mediaId }));

  const doImport = async (paths?: string[]) => {
    const added = await importMedia(paths);
    if (added.length) toast(t("imported", { n: added.length }));
  };

  const onDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDragOver(false);
    const paths: string[] = [];
    for (const f of Array.from(e.dataTransfer.files)) {
      const p = window.gargona.pathForFile(f);
      if (p) paths.push(p);
    }
    if (paths.length) await doImport(paths);
  };

  const transcribe = async (id: string) => {
    // the project's speech language, else Settings › Монтаж › «Язык речи по умолчанию»
    const lang = project?.speechLanguage || defaultSpeechLanguage();
    // Текст lives in the Claude island: a drawer when the window keeps that island a rail
    showClaudeTab("transcript");
    setTranscribing(id, true);
    try {
      await rpc("media.transcribe", { mediaId: id, ...(lang ? { language: lang } : {}) });
    } finally {
      setTranscribing(id, false);
    }
  };

  const menuItems = (x: MediaItem): BinMenuItem[] => [
    { id: "playhead", label: t("menu.atPlayhead"), icon: "plus", onSelect: () => void addToTimeline(x.id, true) },
    { id: "append", label: t("menu.append"), icon: "skipEnd", onSelect: () => void addToTimeline(x.id) },
    ...(x.hasAudio && x.kind !== "motion" ? [{ id: "transcribe", label: t("menu.transcribe"), icon: "headEars" as IconName, sep: true, onSelect: () => void transcribe(x.id) }] : []),
    { id: "ask", label: t("menu.ask"), icon: "nest", agent: true, sep: !(x.hasAudio && x.kind !== "motion"), onSelect: () => void askClaude(t("ask.media", { name: x.name }), `media id ${x.id}`) },
    { id: "passport", label: pm.t("menu"), icon: "card", sep: true, onSelect: () => openPassport(x.id) },
    { id: "reveal", label: t("menu.reveal"), icon: "folder", onSelect: () => void window.gargona.showItem(x.path) },
    { id: "remove", label: t("menu.remove"), icon: "trash", danger: true, sep: true, onSelect: () => void rpc("media.remove", { mediaId: x.id }) },
  ];

  const openMenu = (id: string, x: number, y: number, from: HTMLElement | null, focus = false) => setMenu({ id, x, y, from, focus });

  // Roving tabindex: the selected file, else the last one focused, else the first.
  const shown = strip ? media : list;
  const tabStop = shown.some((x) => x.id === roving) ? roving : shown.some((x) => x.id === selected) ? selected : shown[0]?.id;

  /** Arrows move between files: by one in the strip and the list, by row and column in the grid. */
  const move = (from: HTMLElement, key: string): boolean => {
    const box = listRef.current;
    if (!box) return false;
    const items = [...box.querySelectorAll<HTMLElement>("[data-media-id]")];
    const i = items.indexOf(from);
    if (i < 0 || !items.length) return false;
    const grid = box.classList.contains("sd-grid");
    const cols = grid ? Math.max(1, items.filter((el) => Math.abs(el.offsetTop - items[0].offsetTop) < 2).length) : 1;
    const horizontal = box.classList.contains("sd-strip-list");
    let j = i;
    if (key === "Home") j = 0;
    else if (key === "End") j = items.length - 1;
    else if (key === "ArrowRight") j = grid || horizontal ? i + 1 : i;
    else if (key === "ArrowLeft") j = grid || horizontal ? i - 1 : i;
    else if (key === "ArrowDown") j = horizontal ? i : i + cols;
    else if (key === "ArrowUp") j = horizontal ? i : i - cols;
    else return false;
    j = Math.max(0, Math.min(items.length - 1, j));
    const el = items[j];
    if (el !== from) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    return true;
  };

  const tileProps = (x: MediaItem) => ({
    "data-media-id": x.id,
    draggable: true,
    tabIndex: x.id === tabStop ? 0 : -1,
    onFocus: () => setRoving(x.id),
    role: "option",
    "aria-selected": selected === x.id,
    "aria-label": `${nameOf(x)} · ${sub(x)}`,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData("application/x-gargona-media", x.id);
      e.dataTransfer.effectAllowed = "copy";
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      setState({ selectedMedia: x.id });
    },
    onDoubleClick: () => void addToTimeline(x.id, true),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void addToTimeline(x.id, true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && move(e.currentTarget as HTMLElement, e.key)) {
        // the editor's frame-step and Home / End shortcuts must not see these
        e.preventDefault();
        e.stopPropagation();
      } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openMenu(x.id, r.left + 12, r.top + 12, e.currentTarget as HTMLElement, true);
      }
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      openMenu(x.id, e.clientX, e.clientY, e.currentTarget as HTMLElement);
    },
    title: `${nameOf(x)}\n${x.path}\n${t("tile.hint")}`,
  });

  const dur = (x: MediaItem) => (kindOf(x) === "image" ? "" : fmtHuman(x.duration, { tenths: x.duration < 10 }));
  const menuMedia = menu ? media.find((x) => x.id === menu.id) : undefined;
  const fade = more ? "linear-gradient(to bottom, black calc(100% - 28px), transparent)" : undefined;

  // arrows switch tabs and views here: the editor's frame-step shortcuts must not see them (KeyGuard)
  const tabs = (
    <KeyGuard>
      <Tabs
        className="sd-tabs"
        label={t("tabs.label")}
        value={tab}
        onChange={(v) => setSideUi({ tab: v })}
        items={[
          { value: "media" as SideTab, label: t("tab.media"), count: media.length ? <Count>{media.length}</Count> : undefined, panelId: "sd-panel-media" },
          { value: "create" as SideTab, label: t("tab.create"), panelId: "sd-panel-create" },
        ]}
      />
    </KeyGuard>
  );

  // ───────── strip (a clip is selected) ─────────
  if (strip) {
    const expand = () => (hostFolds ? onToggle?.() : setSideUi({ stripOff: true }));
    return (
      <section
        ref={rootRef}
        className="bin sd-bin"
        data-strip=""
        data-collapsed={collapsed || undefined}
        data-region="media"
        aria-label={t(tab === "media" ? "tab.media" : "tab.create")}
        onClick={() => setMenu(null)}
      >
        <div className="sd-strip">
          <button type="button" className="sd-strip-tab" aria-expanded={false} onClick={expand} title={t("strip.show")}>
            <span>{t(tab === "media" ? "tab.media" : "tab.create")}</span>
            {tab === "media" && media.length > 0 && <Count>{media.length}</Count>}
            <Icon name="chevronDown" size={14} />
          </button>
          {tab === "media" ? (
            <div className="sd-strip-list" role="listbox" aria-label={t("list.label")} ref={listRef}>
              {media.map((x) => (
                <div key={x.id} className="sd-mini g-tile" data-presence-ring="" {...tileProps(x)} data-kind={kindOf(x)}>
                  <Thumb x={x} small />
                  <span className="sd-ring" aria-hidden="true" />
                  <span className="g-sr">{nameOf(x)}</span>
                </div>
              ))}
            </div>
          ) : (
            <TemplateStrip />
          )}
          <IconButton icon="plus" size="s" label={t("import")} kbd="Ctrl+I" onClick={() => void doImport()} />
        </div>
        {menu && menuMedia && <BinMenu at={menu} focus={menu.focus} items={menuItems(menuMedia)} label={t("menu.label")} menuRef={menuRef} onClose={() => setMenu(null)} />}
      </section>
    );
  }

  // ───────── full ─────────
  return (
    <section
      ref={rootRef}
      className="bin sd-bin"
      data-region="media"
      data-tab={tab}
      data-view={ui.view}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={onDrop}
      onClick={() => setMenu(null)}
    >
      <div className="sd-head">
        {tabs}
        <span className="sd-flex" />
        {tab === "media" && <IconButton icon="plus" label={t("import")} kbd="Ctrl+I" onClick={() => void doImport()} />}
        <IconButton icon="chevronUp" label={t("collapse")} onClick={() => (hostFolds ? onToggle?.() : hasSelection ? setSideUi({ stripOff: false }) : undefined)} />
      </div>

      {tab === "create" ? (
        <div className="sd-panel" id="sd-panel-create" role="tabpanel">
          <CreateGallery variant="island" />
        </div>
      ) : (
        <div className="sd-panel" id="sd-panel-media" role="tabpanel">
          <AssetRelinkBanner />
          {media.length > 0 && (
            <div className="sd-tools">
              <TextField
                ref={searchRef}
                size="m"
                icon="search"
                value={q}
                placeholder={t("search")}
                aria-label={t("search.label")}
                onChange={(e) => setQ(e.target.value)}
                onClear={() => setQ("")}
                clearLabel={t("search.clear")}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && q) {
                    e.stopPropagation();
                    setQ("");
                  }
                }}
                className="sd-search"
              />
              <KeyGuard>
                <Segmented
                  label={t("view.label")}
                  value={ui.view}
                  onChange={(v) => setSideUi({ view: v })}
                  options={[
                    { value: "grid", icon: "grid", title: t("view.grid") },
                    { value: "list", icon: "list", title: t("view.list") },
                  ]}
                  className="sd-view"
                />
              </KeyGuard>
            </div>
          )}
          {media.length > 0 && showFilters && (
            <div className="sd-filters" role="toolbar" aria-label={t("filter.label")}>
              {(["all", ...kinds] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="g-chip sd-chip"
                  data-kind="filter"
                  aria-pressed={active === f}
                  onClick={(e) => {
                    setFilter(f);
                    e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                  }}
                >
                  <span>{t(`filter.${f === "image" ? "photo" : f}` as "filter.all")}</span>
                  <span className="sd-chip-n">{counts[f]}</span>
                </button>
              ))}
            </div>
          )}
          {/* ВЗ.2: the one «drop here» zone is the viewer's; the media panel says one quiet line */}
          {!media.length && (
            <p className="sd-empty sd-quiet" data-empty-quiet="media">
              <span>{t("empty.quiet")}</span>
              <span aria-hidden="true">·</span>
              <button type="button" className="g-link" onClick={() => void doImport()}>
                {t("empty.import")}
              </button>
            </p>
          )}
          {q && !list.length && media.length > 0 && <div className="sd-note">{t("no.match", { q })}</div>}
          {media.length > 0 && (
            <div className={ui.view === "list" ? "sd-list" : "sd-grid"} ref={listRef} role="listbox" aria-label={t("list.label")} style={{ maskImage: fade, WebkitMaskImage: fade } as CSSProperties}>
              {list.map((x) => {
                const a = analysis[x.id];
                const k = kindOf(x);
                const gen = isGenerated(x);
                const busy = isTranscribing(x.id);
                if (ui.view === "list")
                  return (
                    <div key={x.id} className="sd-li" data-kind={k} {...tileProps(x)}>
                      <span className="sd-li-thumb g-tile" data-presence-ring="">
                        <Thumb x={x} small />
                        {busy && (
                          <span className="g-tile-progress sd-slit">
                            <i />
                          </span>
                        )}
                      </span>
                      <span className="sd-li-main">
                        <span className="sd-li-name">
                          <span className="sd-ellipsis">{nameOf(x)}</span>
                          {gen && <Icon name="nest" size={12} className="sd-coil" label={t("by.claude")} />}
                          {a?.transcript && <Icon name="quote" size={12} className="sd-quote" label={t("transcribed")} />}
                        </span>
                        <span className="sd-li-sub">
                          <Icon name={KIND_ICON[k]} size={12} className="sd-kind" />
                          <span className="sd-ellipsis">{busy ? t("transcribing") : sub(x)}</span>
                          {busy && <WaitElapsed active />}
                        </span>
                      </span>
                      {dur(x) && <span className="sd-li-dur">{dur(x)}</span>}
                    </div>
                  );
                return (
                  <div key={x.id} className="sd-tile" data-kind={k} {...tileProps(x)}>
                    <div className="sd-thumb g-tile" data-presence-ring="">
                      <Thumb x={x} />
                      <span className="g-tile-type" aria-hidden="true">
                        <Icon name={KIND_ICON[k]} size={14} />
                      </span>
                      {gen && (
                        <span className="g-tile-coil sd-tile-coil" title={t("by.claude")}>
                          <Icon name="nest" size={12} />
                        </span>
                      )}
                      {dur(x) && <span className="g-tile-badge">{dur(x)}</span>}
                      {/* passport marks (E2.2 UI): the creator's own footage, a non-commercial licence */}
                      {(x.gen?.origin === "live" || x.gen?.license?.commercial === false) && (
                        <span className="sd-pp-badge" data-passport-badge={x.gen?.license?.commercial === false ? "nc" : "own"}>
                          {x.gen?.license?.commercial === false ? pm.t("badge.nc") : pm.t("badge.own")}
                        </span>
                      )}
                      {busy && (
                        <span className="g-tile-progress sd-slit">
                          <i />
                        </span>
                      )}
                      <span className="sd-ring" aria-hidden="true" />
                      <span className="sd-tile-acts on-footage" aria-hidden="true">
                        <button
                          type="button"
                          className="sd-tile-btn"
                          tabIndex={-1}
                          aria-label={t("tile.add")}
                          title={t("tile.add")}
                          onClick={(e) => {
                            e.stopPropagation();
                            void addToTimeline(x.id);
                          }}
                        >
                          <Icon name="plus" size={14} />
                        </button>
                        <button
                          type="button"
                          className="sd-tile-btn"
                          tabIndex={-1}
                          aria-label={t("tile.more")}
                          title={t("tile.more")}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            openMenu(x.id, r.left, r.bottom + 4, e.currentTarget.closest<HTMLElement>("[data-media-id]"));
                          }}
                        >
                          <Icon name="more" size={14} />
                        </button>
                      </span>
                    </div>
                    <div className="sd-tile-name">
                      <span className="sd-ellipsis">{nameOf(x)}</span>
                      {a?.transcript && <Icon name="quote" size={12} className="sd-quote" label={t("transcribed")} />}
                    </div>
                    <div className="sd-tile-sub">{busy ? t("transcribing") : sub(x)}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {dragOver && (
        <div className="sd-dropzone" aria-hidden="true">
          <Icon name="upload" size={24} />
          <span>{t("drop")}</span>
        </div>
      )}
      {menu && menuMedia && <BinMenu at={menu} focus={menu.focus} items={menuItems(menuMedia)} label={t("menu.label")} menuRef={menuRef} onClose={() => setMenu(null)} />}
      <PassportHost />
    </section>
  );
}
