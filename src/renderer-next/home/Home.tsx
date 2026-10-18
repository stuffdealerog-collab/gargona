// Home dashboard (DESIGN §5.3). Full window, no editor chrome: the 44 px top bar, the 232 px rail
// and one content island. The hero prompt searches and creates in one field; format and mode tiles
// open the New Project sheet; recent projects scrub on hover; recovered copies, the «Освоиться»
// checklist, templates and Learn follow. Talks to the engine only through ./api (window.gargona).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CrownState } from "../brand";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { Button, Skeleton, toast } from "../ui";
import "./home.css";
import { homeApi, onProjectsChanged, pathForFile, pickMedia, showInFolder } from "./api";
import { defaultLearn, defaultTemplates } from "./catalog";
import { nameFromPrompt, nextUntitledNumber, projectTitle, sizeFor } from "./formats";
import { HeroPrompt, type PromptSubmit } from "./HeroPrompt";
import { HomeRail, HomeTopBar, isCreativeHead, type HomeSection } from "./HomeChrome";
import { Checklist, DropOverlay, EmptyProjects, FeaturedCard, LearnRow, NewProjectRow, RecoveredStrip, ReferencesPage, SectionHead, TemplatesRow, ValuesCard } from "./HomeSections";
import { hm } from "./messages";
import { NewProjectSheet, type NewProjectInit } from "./NewProjectSheet";
import { matchProject, ProjectCollection, ProjectsToolbar, type CardHandlers } from "./ProjectGrid";
import { completeStep, pinnedIn, useHomeState, type ChecklistStep } from "./store";
import type { CreatedProject, CreateIntent, FormatId, HeadLite, HomeLink, LearnItem, LicenceInfo, OpenedProject, ProjectCard, ProjectsList, RecoveredCard, StartMode, TemplateItem } from "./types";

export interface HomeProps {
  /** greeting and avatar; without it the greeting has no name */
  user?: { name: string; first?: string };
  /** subscription for the plan chip; undefined → rpc licence.status (chip hidden if unavailable) */
  licence?: LicenceInfo | null;
  /** heads for the crown and the rail count; undefined → rpc heads.get */
  heads?: HeadLite[] | null;
  /** false shows «Claude Code не найден» under the prompt with «Подключить» */
  claudeReady?: boolean;
  /** default format of the prompt chip (onboarding «Что вы снимаете?»); default 9:16 */
  defaultFormat?: FormatId;
  templates?: TemplateItem[];
  learn?: LearnItem[];
  /** app version for «Что нового в …» */
  version?: string;
  /** px kept free at the top-right for the Windows titleBarOverlay buttons; default 138 */
  windowControlsInset?: number;
  initialSection?: HomeSection;
  /** open the New Project sheet on mount (e.g. Ctrl+N pressed in the workspace routes here) */
  initialSheet?: NewProjectInit;
  /** play the 40 ms section stagger (after the intro); default true */
  entrance?: boolean;
  /** mounted under the intro floor ahead of the hand-off: hold the stagger until this turns false */
  holdEntrance?: boolean;
  /** shows the mic button in the prompt (hold to dictate is the app's) */
  canDictate?: boolean;
  /** the engine now has this project open: switch to the workspace (shared-element zoom from posterRect) */
  onOpened: (r: OpenedProject) => void;
  /** links out of Home: Settings, Help, Heads, References, Activation, palette, Telegram channel… */
  onLink?: (l: HomeLink) => void;
  onLearn?: (item: LearnItem) => void;
  /** «Показать как» on the checklist; default: create → New Project sheet, others → onLink("help") */
  onChecklistStep?: (s: ChecklistStep) => void;
  /** folder picker for the sheet (default: window.gargona.dialog.openFolder if the preload has it) */
  onPickFolder?: () => Promise<string | null>;
  /** Home binds Ctrl+K (→ onLink("palette") while a project is open, otherwise focuses the prompt); pass false when the app's palette owns Ctrl+K globally */
  bindCtrlK?: boolean;
  /**
   * The Home › Головы page (§5.8): the app renders its Heads panel here; `ask` puts a prompt into the
   * Home prompt. Without it the rail item goes through onLink("heads").
   */
  renderHeads?: (api: { ask: (text: string) => void }) => ReactNode;
  /** a small status at the right of the top bar (the update pill, a component downloading) */
  topBarExtra?: ReactNode;
  /** a line under the prompt next to «Claude Code не найден» (e.g. «FFmpeg не установлен — Установить») */
  notice?: ReactNode;
}

type SheetState = { open: boolean; init?: NewProjectInit };

const lastTouched = (p: ProjectCard) => Math.max(p.openedAt ?? 0, p.modifiedAt);

function greetingKey(h: number): "morning" | "day" | "evening" | "night" {
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "day";
  if (h >= 17 && h < 23) return "evening";
  return "night";
}

export function Home({
  user, licence: licenceProp, heads: headsProp, claudeReady, defaultFormat = "9:16", templates, learn, version, windowControlsInset = 138,
  initialSection = "home", initialSheet, entrance = true, holdEntrance = false, canDictate, onOpened, onLink, onLearn, onChecklistStep, onPickFolder, bindCtrlK = true, renderHeads,
  topBarExtra, notice,
}: HomeProps) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const home = useHomeState();
  const [list, setList] = useState<ProjectsList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [heads, setHeads] = useState<HeadLite[] | null>(headsProp ?? null);
  const [licence, setLicence] = useState<LicenceInfo | null>(licenceProp ?? null);
  const [section, setSection] = useState<HomeSection>(initialSection);
  const [sheet, setSheet] = useState<SheetState>(initialSheet ? { open: true, init: initialSheet } : { open: false });
  const [filter, setFilter] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fill, setFill] = useState<{ text: string; seq: number } | null>(null);
  const focusPrompt = useRef<(() => void) | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const hidden = useRef(new Set<string>());

  // ── data ──
  const refresh = useCallback(async () => {
    try {
      const l = await homeApi.list();
      setList({ ...l, projects: l.projects.filter((p) => !hidden.current.has(p.path)) });
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    let timer: number | undefined;
    const off = onProjectsChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 600);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (headsProp !== undefined) setHeads(headsProp);
    else void homeApi.heads().then((h) => setHeads(Array.isArray(h) ? h : null));
  }, [headsProp]);

  useEffect(() => {
    if (licenceProp !== undefined) setLicence(licenceProp);
    else void homeApi.licence().then((l) => setLicence(l && typeof l === "object" && "kind" in l ? l : null));
  }, [licenceProp]);

  // the engine names an unnamed project «Untitled»: every card, row and the recovered strip read it in the UI language
  const untitledName = t("np.untitled", { n: "" }).trim();
  const projects = useMemo(() => (list?.projects ?? []).map((p) => (projectTitle(p.name, untitledName) === p.name ? p : { ...p, name: projectTitle(p.name, untitledName) })), [list, untitledName]);
  const recovered = useMemo(() => (list?.recovered ?? []).map((r) => (projectTitle(r.name, untitledName) === r.name ? r : { ...r, name: projectTitle(r.name, untitledName) })), [list, untitledName]);
  const pinnedList = useMemo(() => projects.filter((p) => p.pinned || pinnedIn(home.pins, p.path)), [projects, home.pins]);
  const featured = useMemo(() => {
    if (!projects.length) return null;
    return projects.find((p) => p.current) ?? [...projects].sort((a, b) => lastTouched(b) - lastTouched(a))[0];
  }, [projects]);
  // a project is open in the engine right now (its Board / palette live in the workspace)
  const hasCurrent = useMemo(() => projects.some((p) => p.current), [projects]);
  const crown: CrownState[] = useMemo(
    () =>
      (heads ?? [])
        .filter((h) => isCreativeHead(h) && h.status !== "missing" && h.status !== "failed")
        .map((h) => (h.working ? "working" : h.status === "needs-auth" ? "signin" : "idle")),
    [heads],
  );
  const filtered = useMemo(() => (filter.trim() ? projects.filter((p) => matchProject(p, filter)) : projects), [projects, filter]);
  const tpls = useMemo(() => templates ?? defaultTemplates(lang), [templates, lang]);
  const lessons = useMemo(() => learn ?? defaultLearn(lang), [learn, lang]);

  const link = useCallback((l: HomeLink) => onLink?.(l), [onLink]);

  // ── actions ──
  const openCard = useCallback(
    async (card: ProjectCard, posterRect?: DOMRect) => {
      if (card.current) {
        onOpened({ source: "open", card, posterRect });
        return;
      }
      try {
        await homeApi.open(card.path);
        onOpened({ source: "open", card, posterRect });
      } catch (e) {
        toast({ tone: "error", text: tm("proj.openFailed", { name: card.name, reason: e instanceof Error ? e.message : String(e) }) });
      }
    },
    [onOpened, tm],
  );

  const handlers: CardHandlers = useMemo(
    () => ({
      onOpen: (p, rect) => void openCard(p, rect),
      onReveal: (p) => showInFolder(p.path),
      onForget: async (p) => {
        hidden.current.add(p.path);
        setList((l) => (l ? { ...l, projects: l.projects.filter((x) => x.path !== p.path) } : l));
        try {
          await homeApi.forget(p.path);
          toast({ tone: "info", text: tm("proj.forgot", { name: p.name }) });
        } catch (e) {
          hidden.current.delete(p.path);
          toast({ tone: "error", text: String(e instanceof Error ? e.message : e) });
          void refresh();
        }
      },
    }),
    [openCard, refresh, tm],
  );

  const created = useCallback(
    (project: CreatedProject, intent: CreateIntent) => {
      completeStep("create");
      if (intent.files?.length) completeStep("import");
      onOpened({ source: "create", project, intent });
    },
    [onOpened],
  );

  const untitled = useCallback(() => {
    const base = t("np.untitled", { n: "" }).trim();
    return t("np.untitled", { n: nextUntitledNumber([...projects.map((p) => p.name), ...recovered.map((r) => r.name)], base) });
  }, [projects, recovered, t]);

  const createQuick = useCallback(
    async (opts: { name: string; format: FormatId; brief?: string; files?: string[]; intent: Omit<CreateIntent, "format" | "files"> }) => {
      setBusy(true);
      try {
        const size = sizeFor(opts.format, "1080");
        const project = await homeApi.create({ name: opts.name, format: opts.format, width: size.width, height: size.height, fps: 30, brief: opts.brief });
        if (opts.files?.length) await homeApi.importMedia(opts.files).catch(() => undefined);
        created(project, { ...opts.intent, format: opts.format, files: opts.files?.length ? opts.files : undefined });
        void refresh();
        return true;
      } catch (e) {
        toast({ tone: "error", text: tm("np.error", { reason: e instanceof Error ? e.message : String(e) }) });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [created, refresh, tm],
  );

  const submitPrompt = useCallback(
    (s: PromptSubmit) => {
      const hasRefs = s.references.length > 0;
      const name = s.prompt ? nameFromPrompt(s.prompt) : hasRefs ? s.references[0].handle.replace(/^@/, "") : untitled();
      const mode: StartMode = hasRefs ? "ref" : s.prompt ? "idea" : "files";
      return createQuick({
        name,
        format: s.format,
        brief: s.prompt || undefined,
        files: s.files,
        intent: { mode, prompt: s.prompt || undefined, agentMode: s.agentMode, work: s.work === "fast" ? "fast" : undefined, references: hasRefs ? s.references : undefined, study: hasRefs || undefined, layout: mode === "files" ? "edit" : "create" },
      });
    },
    [createQuick, untitled],
  );

  const importFiles = useCallback(
    (files: string[]) => {
      if (!files.length) return;
      const first = files[0].split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "";
      void createQuick({ name: first || untitled(), format: defaultFormat, files, intent: { mode: "files", layout: "edit" } });
    },
    [createQuick, defaultFormat, untitled],
  );

  const recover = useCallback(
    async (r: RecoveredCard) => {
      try {
        const project = await homeApi.recover(r.id);
        setList((l) => (l ? { ...l, recovered: l.recovered.filter((x) => x.id !== r.id) } : l));
        onOpened({ source: "recover", project });
        void refresh();
      } catch (e) {
        toast({ tone: "error", text: String(e instanceof Error ? e.message : e) });
      }
    },
    [onOpened, refresh],
  );

  const discard = useCallback(
    async (r: RecoveredCard) => {
      setList((l) => (l ? { ...l, recovered: l.recovered.filter((x) => x.id !== r.id) } : l));
      await homeApi.discardRecovered(r.id).catch(() => undefined);
      void refresh();
    },
    [refresh],
  );

  const openSheet = useCallback((init?: NewProjectInit) => setSheet({ open: true, init }), []);

  const onMode = useCallback(
    (m: StartMode) => {
      if (m === "files") openSheet({ mode: "blank", pickFiles: true, format: defaultFormat });
      else openSheet({ mode: m, format: defaultFormat });
    },
    [openSheet, defaultFormat],
  );

  const goSection = useCallback(
    (s: HomeSection) => {
      // References: the open project's dossiers are on its Board; with none open, the Home page.
      // Heads: the Home page (3–4 columns) when the app gives one, else the workspace tab (§5.3, §5.8).
      if ((s === "references" && hasCurrent && onLink) || (s === "heads" && !renderHeads && onLink)) {
        link(s);
        return;
      }
      setSection(s);
      const anchor = s === "templates" ? "gh-templates" : s === "learn" ? "gh-learn" : null;
      requestAnimationFrame(() => {
        const sc = scroller.current;
        if (!sc) return;
        if (anchor) {
          const el = sc.querySelector<HTMLElement>(`#${anchor}`);
          if (el) sc.scrollTo({ top: el.offsetTop - 24, behavior: "smooth" });
        } else sc.scrollTo({ top: 0 });
      });
    },
    [link, hasCurrent, onLink, renderHeads],
  );

  const askFromPage = useCallback((text: string) => {
    setSection("home");
    setFill({ text, seq: Date.now() });
    requestAnimationFrame(() => {
      scroller.current?.scrollTo({ top: 0 });
      focusPrompt.current?.();
    });
  }, []);

  // keyboard: Ctrl+N new project, "/" focuses the prompt, Ctrl+K palette (or the prompt), Ctrl+Shift+O continue
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet.open || e.defaultPrevented) return;
      const typing = e.target instanceof HTMLElement && (e.target.closest("input, textarea, [contenteditable='true']") !== null);
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        openSheet({ format: defaultFormat });
      } else if (bindCtrlK && ctrl && !e.shiftKey && e.code === "KeyK") {
        e.preventDefault();
        // the palette lives in the workspace: only jump there when a project is open (never into an empty «Без названия»)
        if (onLink && hasCurrent) onLink("palette");
        else {
          if (section !== "home") setSection("home");
          requestAnimationFrame(() => focusPrompt.current?.());
        }
      } else if (ctrl && e.shiftKey && e.code === "KeyO" && featured) {
        e.preventDefault();
        void openCard(featured);
      } else if (!typing && !ctrl && !e.altKey && (e.key === "/" || (e.code === "Slash" && !e.shiftKey))) {
        e.preventDefault();
        if (section !== "home") setSection("home");
        requestAnimationFrame(() => focusPrompt.current?.());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet.open, openSheet, defaultFormat, onLink, featured, openCard, section, bindCtrlK, hasCurrent]);

  // drop files anywhere on Home → create a project and import
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const paths = Array.from(e.dataTransfer?.files ?? []).map((f) => pathForFile(f)).filter(Boolean);
      importFiles(paths);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [importFiles]);

  // scrollspy for the rail (home ↔ templates ↔ learn); the full pages (projects, heads, references) keep theirs
  const fullPage = section === "projects" || section === "heads" || section === "references";
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || fullPage) return;
    const onScroll = () => {
      const top = sc.scrollTop + sc.clientHeight * 0.35;
      const learnEl = sc.querySelector<HTMLElement>("#gh-learn");
      const tplEl = sc.querySelector<HTMLElement>("#gh-templates");
      const nearBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 8;
      const next: HomeSection = learnEl && (top >= learnEl.offsetTop || nearBottom) ? "learn" : tplEl && top >= tplEl.offsetTop ? "templates" : "home";
      setSection((s) => (s === "projects" || s === "heads" || s === "references" ? s : next));
    };
    sc.addEventListener("scroll", onScroll, { passive: true });
    return () => sc.removeEventListener("scroll", onScroll);
  }, [section, fullPage]);

  const searchClick = () => {
    if (onLink && hasCurrent) {
      onLink("palette");
      return;
    }
    setSection("home");
    requestAnimationFrame(() => focusPrompt.current?.());
  };

  const checklistStep = (s: ChecklistStep) => {
    if (onChecklistStep) onChecklistStep(s);
    else if (s === "create") openSheet({ format: defaultFormat });
    else link("help");
  };

  const greeting = user?.first || user?.name ? t(`home.greeting${greetingSuffix(greetingKey(new Date().getHours()))}`, { name: user.first ?? user.name }) : tm(`greet.${greetingKey(new Date().getHours())}`);
  const projectsView = section === "projects";
  let stagger = 0;
  const enter = (): CSSProperties | undefined => (entrance ? ({ ["--i" as string]: stagger++ } as CSSProperties) : undefined);

  return (
    <div className="gh" data-entrance={entrance || undefined} data-hold={(entrance && holdEntrance) || undefined}>
      <HomeTopBar crown={crown} user={user} inset={windowControlsInset} onLink={link} onSearch={searchClick} extra={topBarExtra} />
      <HomeRail section={section} onSection={goSection} heads={heads} pinned={pinnedList} licence={licence} onOpen={(p) => void openCard(p)} onLink={link} />
      <div className="gh-main" ref={scroller} data-scroll="">
        {section === "heads" && renderHeads ? (
          <div className="gh-inner gh-inner-page gh-page-heads">{renderHeads({ ask: askFromPage })}</div>
        ) : section === "references" ? (
          <ReferencesPage onStudy={() => openSheet({ mode: "ref", format: defaultFormat })} />
        ) : projectsView ? (
          <div className="gh-inner gh-inner-projects">
            <header className="gh-page-head" style={enter()}>
              <h1>
                {t("nav.projects")}
                {list && <span className="gh-sec-count">{projects.length}</span>}
              </h1>
              <ProjectsToolbar filter={filter} onFilter={setFilter} />
            </header>
            {recovered.length > 0 && (
              <div style={enter()}>
                <RecoveredStrip items={recovered} onRestore={recover} onDiscard={discard} />
              </div>
            )}
            <div style={enter()}>
              {!list ? <GridSkeleton /> : projects.length ? <ProjectCollection projects={filtered} handlers={handlers} onNew={() => openSheet({ format: defaultFormat })} emptyQuery={filter.trim() || undefined} /> : <EmptyProjects onExample={() => link("example")} onImport={async () => importFiles(await pickMedia())} />}
            </div>
          </div>
        ) : (
          <div className="gh-inner">
            <section className="gh-hero" data-featured={featured || !list || !projects.length ? "" : undefined} style={enter()}>
              <div className="gh-hero-main">
                <p className="gh-greet">{greeting}</p>
                <h1 className="gh-question">{t("home.question")}</h1>
                <HeroPrompt projects={projects} defaultFormat={defaultFormat} busy={busy} onSubmit={submitPrompt} onOpenProject={(p) => void openCard(p)} onDictate={canDictate ? () => link("dictate") : undefined} focusRef={focusPrompt} fill={fill} />
                <div className="gh-suggest" role="list">
                  {(["shorts", "intro", "breakdown", "podcast"] as const).map((k, i) => (
                    <button key={k} type="button" role="listitem" className="g-chip gh-suggest-chip" onClick={() => setFill({ text: tm(`sugg.${k}.p`), seq: Date.now() + i })}>
                      <Icon name={k === "shorts" ? "aspect916" : k === "intro" ? "type" : k === "breakdown" ? "dossier" : "mic"} size={14} />
                      <span>{tm(`sugg.${k}`)}</span>
                    </button>
                  ))}
                </div>
                {claudeReady === false && (
                  <p className="gh-claude-off" role="status">
                    <Icon name="warning" size={16} />
                    <span>{tm("claude.off")}</span>
                    <Button variant="link" size="s" onClick={() => link("connect-claude")}>
                      {tm("claude.connect")}
                    </Button>
                  </p>
                )}
                {notice}
              </div>
              {featured ? <FeaturedCard p={featured} handlers={handlers} /> : list ? <ValuesCard /> : <FeatureSkeleton />}
            </section>

            {recovered.length > 0 && (
              <div style={enter()}>
                <RecoveredStrip items={recovered} onRestore={recover} onDiscard={discard} />
              </div>
            )}

            <div style={enter()}>
              <NewProjectRow onFormat={(f) => openSheet({ format: f })} onMode={onMode} />
            </div>

            <section className="gh-sec" aria-labelledby="gh-proj-h" style={enter()}>
              <SectionHead title={t("nav.projects")} count={list && projects.length ? projects.length : undefined} id="gh-proj-h">
                {projects.length > 0 && <ProjectsToolbar />}
                {projects.length > 7 && (
                  <Button variant="ghost" size="s" iconEnd="arrowRight" onClick={() => goSection("projects")}>
                    {tm("proj.all")}
                  </Button>
                )}
              </SectionHead>
              {loadError ? (
                <div className="gh-nomatch" role="alert">
                  <Icon name="error" size={20} />
                  <span>{t("err.generic", { reason: loadError, fix: "" }).replace(/\s*\.\s*$/, "")}</span>
                  <Button size="s" onClick={() => void refresh()}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : !list ? (
                <GridSkeleton />
              ) : projects.length ? (
                <ProjectCollection projects={projects} handlers={handlers} onNew={() => openSheet({ format: defaultFormat })} limit={7} />
              ) : (
                <EmptyProjects onExample={() => link("example")} onImport={async () => importFiles(await pickMedia())} />
              )}
            </section>

            <div style={enter()}>
              <Checklist onStep={checklistStep} />
            </div>

            <div style={enter()}>
              <TemplatesRow items={tpls} onPick={(tpl) => openSheet({ mode: "template", templateId: tpl.id, format: tpl.format })} onAll={() => openSheet({ mode: "template", format: defaultFormat })} />
            </div>

            <div style={enter()}>
              <LearnRow items={lessons} version={version} onOpen={(l) => onLearn?.(l)} onWhatsNew={() => link("whats-new")} onChannel={() => link("channel")} />
            </div>
          </div>
        )}
      </div>
      <DropOverlay show={dragging} />

      <NewProjectSheet
        open={sheet.open}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
        initial={sheet.init}
        root={list?.root}
        existingNames={[...projects.map((p) => p.name), ...recovered.map((r) => r.name)]}
        templates={tpls}
        onPickFolder={onPickFolder}
        onCreated={({ project, intent }) => {
          created(project, intent);
          void refresh();
        }}
      />
    </div>
  );
}

function greetingSuffix(k: "morning" | "day" | "evening" | "night"): "" | ".morning" | ".day" | ".night" {
  return k === "evening" ? "" : (`.${k}` as ".morning" | ".day" | ".night");
}

function FeatureSkeleton() {
  return (
    <div className="gh-feature" aria-hidden="true">
      <div className="gh-feature-label">
        <Skeleton width={72} height={12} />
      </div>
      <div className="gh-skel-card">
        <Skeleton height="auto" className="gh-skel-poster" />
        <Skeleton width="56%" height={14} />
        <Skeleton width="38%" height={12} />
      </div>
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="gh-grid" aria-hidden="true" style={{ ["--card-w" as string]: "260px" }}>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="gh-skel-card">
          <Skeleton height="auto" className="gh-skel-poster" />
          <Skeleton width="62%" height={14} />
          <Skeleton width="40%" height={12} />
        </div>
      ))}
    </div>
  );
}

