// The window's root (DESIGN §5): boot intro → «Подготовка студии» (first run of a packaged app while
// FFmpeg is missing) → activation (when a licence is required) → onboarding (first run) → Home ⇄ the
// project workspace. The workspace is the editor (App.tsx); Home, setup, onboarding, activation and
// the intro come from the «Взгляд» shell in src/renderer-next. Opened by Gargona-Setup
// (--from-installer), the full intro plays even on a later launch: the installer's last frame flows in.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import App, { requestPalette } from "../App";
import Heads from "../components/Heads";
import SettingsDialog, { openSettings } from "../components/SettingsDialog";
import { ToastBridge } from "../ws/viewer-toasts";
import { brainSend } from "../brain";
import { getState, setPrefs, setState, subscribeStore, toast as oldToast, useStore, type HeadInfo } from "../store";
import { showClaudeTab } from "../ws/side-state";
import { UiRoot, getResolvedTheme, setUiPrefs, startThemeSync, useResolvedTheme } from "../../renderer-next";
import { Intro, dismissBootIntro, introFromInstaller } from "../../renderer-next/intro";
import {
  FfmpegNeeded,
  FfmpegNotice,
  RECOMMENDED,
  Setup,
  SetupStatus,
  appInfo,
  cancelComponent,
  getComponents,
  installComponent,
  isFfmpegMissingError,
  isUsable,
  loadComponents,
  requestFfmpeg,
  setSetupBridge,
  startSetup,
  useComponents,
} from "../../renderer-next/setup";
import { CoachTourHost, workspaceTour, type CoachStep } from "../../renderer-next/coach";
import { Home, type HeadLite, type HomeLink, type LicenceInfo, type OpenedProject } from "../../renderer-next/home";
import { Onboarding, type ChannelRef, type ClaudeStatus, type MemberCardData, type OnboardingHead, type OnboardingResult } from "../../renderer-next/onboarding";
import { Activation, createRpcLicenseClient, deriveLicenseView, isLicensed, type ActivationLinks, type LicenseStatus } from "../../renderer-next/activation";
import { FLAGS, closeSetup, closeSpiraWindow, flag, openSetup, setFlag, setScreen, startWorkspaceTour, useScreen, useSetupOverlay, useSpiraWindow, type Screen } from "./nav";
import { WhatsNewDialog } from "../ws/link-markers";
import { startFast } from "../ws/fast-run";
import { fm } from "../ws/fast.messages";
import { BetaConsentHost, startUiTelemetry } from "../ws/telemetry";
import { CloudConfirmHost } from "../components/CloudConfirm";
import { SpiraAskHost, SpiraWindow, resetSpira } from "../spira";
import { RegionGate, profileOf, type AckStatus, type RegionProfile } from "../../renderer-next/region";
import { getLang } from "../../renderer-next";
import { ackStatus, acknowledge, brainChoice, chooseCloudBrain, declareCountry, savedCountry, serverRegion, setRegion, useRegion } from "../region";
import "./shell.css";

const licenseClient = createRpcLicenseClient();

async function call<T>(method: string, params?: unknown): Promise<T | null> {
  try {
    const r = await window.gargona.rpc(method, params);
    return r.error ? null : (r.result as T);
  } catch {
    return null;
  }
}

/** Home's plan chip from the licence status (§5.3 rail, §5.13 states). */
function licenceInfo(s: LicenseStatus | null): LicenceInfo | null {
  if (!s) return null;
  const v = deriveLicenseView(s);
  const kind: LicenceInfo["kind"] = v.state === "active" ? "pro" : v.state;
  return { kind, daysLeft: v.daysLeft, share: v.share, until: v.until ? v.until.getTime() : null, offlineDaysLeft: v.offlineDaysLeft };
}

function activationLinks(server: string): ActivationLinks {
  const base = (server || "").replace(/\/+$/, "");
  return { buy: `${base}/pricing`, account: `${base}/app`, support: { label: base.replace(/^https?:\/\//, "") + "/app/help", url: `${base}/app/help` } };
}

const HEAD_KINDS = new Set<OnboardingHead["kind"]>(["edit", "motion", "ears", "eyes", "image", "video", "voice", "music", "sounds", "3d", "research", "other"]);

async function loadHeads(): Promise<OnboardingHead[]> {
  const list = (await call<any[]>("heads.get")) || [];
  return list.map((h) => ({ id: h.id, label: h.label, kind: HEAD_KINDS.has(h.kind) ? h.kind : "other", source: h.source, status: h.status, blurb: h.blurb }));
}

async function checkClaude(): Promise<ClaudeStatus> {
  const [st, inst] = await Promise.all([window.gargona.brain.status().catch(() => null), window.gargona.installStatus().catch(() => null)]);
  // Just installed with one click (components): the Brain finds the CLI on its next sign-in, so the
  // step asks to sign in («Войти» → brain.login) instead of saying it is missing.
  const comp = getComponents().byId.claude;
  const justInstalled = !st?.cliPath && isUsable(comp) && !!comp.path;
  const code: ClaudeStatus["code"] = justInstalled
    ? { state: "signin", version: comp.version ?? null, path: comp.path ?? null }
    : !st?.cliPath
      ? { state: "missing" }
      : st.authError
        ? { state: "signin", version: st.cliVersion, path: st.cliPath }
        : { state: "found", version: st.cliVersion, path: st.cliPath };
  // connected: Gargona is registered where Claude Desktop reads it; available: Claude Desktop is on this
  // machine but Gargona is not (yet) in its config — e.g. the QA flavour next to the product.
  const desktop: ClaudeStatus["desktop"] = { state: inst?.desktopInstalled ? "connected" : inst?.desktopPresent ? "available" : "missing" };
  return { code, desktop };
}

/** Reopen the most recent project (recent list, newest first); false when there is none. */
async function reopenLast(): Promise<boolean> {
  const list = await call<{ projects?: { path: string; current?: boolean }[] }>("projects.list");
  const last = list?.projects?.[0];
  if (!last?.path) return false;
  if (last.current) return true;
  return (await call("project.open", { path: last.path })) !== null;
}

/**
 * Run `fn` once the workspace has mounted and laid out its islands (it reads the island modes from
 * `.ws-app`, e.g. to open a rail's drawer instead of an expanded island).
 */
function whenWorkspace(fn: () => void, tries = 40) {
  if (document.querySelector(".ws-app[data-claude-island]")) {
    requestAnimationFrame(() => requestAnimationFrame(fn));
    return;
  }
  if (tries > 0) requestAnimationFrame(() => whenWorkspace(fn, tries - 1));
}

/** Activity that changes something (or opens/exports): only that pulls the creator from Home into the workspace. */
const PULLS_TO_WORKSPACE = /^(project\.(new|open|duplicate|settings)|projects\.(create|open|recover)|export\.start|motion\.|media\.(import|importUrl)|storyboard\.(set|assemble)|captions\.)/;

/**
 * The Brain's first message for references pasted on Home: a Telegram channel is studied (Style DNA); a
 * YouTube video becomes a link marker and a YouTube channel a list of its videos — Gargona never
 * downloads YouTube videos (note 22, variant C).
 */
/**
 * Resolves true once the editor store holds the project `id` (Home opened it; the store hears the
 * "project" event a moment later), false after `ms`. Without an id: whatever project the store has.
 */
function whenProject(id: string | undefined, ms = 8000): Promise<boolean> {
  const has = () => (id ? getState().project?.id === id : !!getState().project);
  if (has()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let off = () => {};
    const timer = window.setTimeout(() => {
      off();
      resolve(has());
    }, ms);
    off = subscribeStore(() => {
      if (!has()) return;
      window.clearTimeout(timer);
      off();
      resolve(true);
    });
  });
}

function studyPrompt(refs: { url: string; handle: string; kind?: string }[]): string {
  return refs
    .map((r) => {
      const name = r.handle || r.url;
      if (r.kind === "youtube-video") return `Поставь метку-ссылку на ролик ${r.url} (link_marker_add) и запиши данные ролика в референсы. Ролик не скачиваем: файл фрагмента — от автора, по лицензии или из моей YouTube Studio.`;
      if (r.kind === "youtube-channel") return `Посмотри список роликов канала ${name} (${r.url}) через channel_style — только данные YouTube, без скачивания — и подскажи, что взять из упаковки: темы, длину, заголовки.`;
      return `Изучи стиль ${name} (${r.url}) через channel_style и сохрани Style DNA в проект: возьми принципы, не копируй.`;
    })
    .join("\n");
}

/** The workspace tour (DESIGN §5.2): five stops led by the snake, with the editor's own tab hooks first. */
const TOUR_EXTRA: Record<string, string[]> = {
  brain: ['#ws-tab-brain', '[data-island="claude"]'],
  board: ['#ws-tab-board'],
  create: ['[role="tab"][data-value="create"]'],
  viewer: ['[data-island="viewer"]'],
  export: ['.ws-export'],
};
function editorTour(): CoachStep[] {
  return workspaceTour().map((s) => ({ ...s, target: [...(TOUR_EXTRA[s.id] || []), ...(Array.isArray(s.target) ? s.target : [s.target])] as CoachStep["target"] }));
}
const TOURS = { workspace: editorTour };

/** Error boundary: never leave the boot intro over a crashed screen. */
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    dismissBootIntro();
    console.error("[shell]", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="shell-crash" role="alert">
        <p>Что-то пошло не так в интерфейсе: {this.state.error.message}</p>
        <button className="g-btn" data-variant="secondary" onClick={() => location.reload()}>
          Перезагрузить окно
        </button>
      </div>
    );
  }
}

/** The editor keeps its own theme pref (old store): mirror the resolved «Взгляд» theme into it. */
function useThemeBridge() {
  const resolved = useResolvedTheme();
  useEffect(() => {
    if (getState().prefs.theme !== resolved.theme) setPrefs({ theme: resolved.theme });
  }, [resolved.theme]);
  // The old Settings dialog still writes prefs.theme: follow it until S4 moves it to UiPrefs.
  // Only a change made after boot counts: at boot the «Взгляд» prefs are the source of truth.
  const oldTheme = useStore((s) => s.prefs.theme);
  const seen = useRef(oldTheme);
  useEffect(() => {
    if (seen.current === oldTheme) return;
    seen.current = oldTheme;
    if (oldTheme !== getResolvedTheme().theme) setUiPrefs({ theme: oldTheme });
  }, [oldTheme]);
  // Native window controls and the window background follow the theme (§3.1).
  useEffect(() => startThemeSync((r) => void window.gargona.windowChrome?.({ theme: r.theme })), []);
}

function startScreen(): Screen | null {
  const q = new URLSearchParams(location.search).get("start");
  return q === "workspace" || q === "home" || q === "onboarding" || q === "activation" || q === "setup" || q === "region" ? q : null;
}

// ── FFmpeg missing in the workspace (dev, or the setup was skipped) ──
// An import that failed on a missing FFmpeg raises «Нужен FFmpeg — Установить» instead of the raw engine
// error, and Export asks for FFmpeg before opening when the components list already knows it is missing.
// Store listeners run synchronously inside setState, so the raw toast is gone before React renders it.
let ffmpegGuard = false;
function installFfmpegGuard(): void {
  if (ffmpegGuard) return;
  ffmpegGuard = true;
  startSetup();
  let lastExport = getState().showExport;
  subscribeStore(() => {
    const s = getState();
    const raw = s.toasts.find((t) => t.kind === "error" && isFfmpegMissingError(t.text));
    if (raw) {
      setState((st) => ({ toasts: st.toasts.filter((t) => t.id !== raw.id) }));
      requestFfmpeg("import");
    }
    const ex = getState().showExport;
    if (ex && !lastExport) {
      const c = getComponents();
      if (c.loaded && c.available && !isUsable(c.byId.ffmpeg)) {
        lastExport = false;
        setState({ showExport: false });
        requestFfmpeg("export");
        return;
      }
    }
    lastExport = ex;
  });
}

// Test harness hook (test/lib/drive.mjs): drive the setup UI with a mock components / updates bridge.
(window as unknown as { __gargonaSetup: unknown }).__gargonaSetup = {
  setBridge: setSetupBridge,
  openSetup,
  openSettings,
  requestFfmpeg,
  /** raise an editor error toast, as a failed UI import would (checks the «Нужен FFmpeg» mapping) */
  engineError: (text: string) => oldToast(text, "error"),
};

export default function Root() {
  useThemeBridge();
  const screen = useScreen();
  const [licence, setLicence] = useState<LicenseStatus | null>(null);
  const [user, setUser] = useState<{ name: string } | null>(null);
  const [heads, setHeads] = useState<HeadLite[] | null>(null);
  const [claudeReady, setClaudeReady] = useState(true);
  const [held, setHeld] = useState(true);
  const [ready, setReady] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const showSettings = useStore((s) => s.showSettings);
  const welcomed = flag(FLAGS.welcomed) === "1";
  // first run, or the window Gargona-Setup opened: the full 2.6 s intro (the installer's last frame flows in)
  const full = useRef(!welcomed || introFromInstaller() || new URLSearchParams(location.search).get("intro") === "full").current;
  const afterSetup = useRef<Screen>("home");
  // R1.1: the first launch's country question / the region acknowledgement, and where the boot goes after it
  const [gate, setGate] = useState<{ start: "country" | "ack"; country: string | null; server: RegionProfile | null; ack: AckStatus | null } | null>(null);
  const afterRegion = useRef<Screen>("home");
  const region = useRegion();
  const overlay = useSetupOverlay();
  // sprint 5a: the Spira window over the workspace (the project stays mounted under it, inert)
  const spira = useSpiraWindow();
  const spiraUp = screen === "workspace" && !!spira;
  // leaving the workspace (Home, onboarding…) closes the window: it is the open project's
  useEffect(() => {
    if (screen !== "workspace") closeSpiraWindow();
  }, [screen]);
  // another project opened under the window (Claude opened it, or the person from a menu): the window and
  // its state are the old project's — its list, its draft, its run (the engine stops the old runs) — so the
  // window closes and starts clean; saving project A's draft into project B would fail anyway
  const projectId = useStore((s) => s.project?.id ?? null);
  const lastProject = useRef(projectId);
  useEffect(() => {
    const was = lastProject.current;
    lastProject.current = projectId;
    if (was === projectId || was === null) return;
    closeSpiraWindow();
    resetSpira();
  }, [projectId]);
  const comps = useComponents();
  useEffect(installFfmpegGuard, []);
  useEffect(startUiTelemetry, []);
  // Claude Code arrived (one-click install): Home stops saying «Claude Code не найден»
  const claudeUsable = isUsable(comps.byId.claude);
  useEffect(() => {
    if (claudeUsable) setClaudeReady(true);
  }, [claudeUsable]);

  // Boot: decide the first screen from the cached licence (no network) and the first-run flag.
  useEffect(() => {
    let live = true;
    void (async () => {
      const [lic, u, st] = await Promise.all([call<LicenseStatus & { required?: boolean }>("license.peek"), window.gargona.systemUser?.().catch(() => null), window.gargona.brain.status().catch(() => null)]);
      if (!live) return;
      setLicence(lic);
      setUser(u ? { name: u.name } : null);
      setClaudeReady(!!st?.cliPath);
      const forced = startScreen();
      let after: Screen = lic?.required && !isLicensed(lic) ? "activation" : !welcomed ? "onboarding" : "home";
      // R1.1 (note 23 §2.4): the first launch waits for «Где вы сейчас находитесь?»; Russia or Belarus in the
      // answer, the licence or the server's /api/region asks for the acknowledgement once (and again for a
      // new text). A forced start (tests, ?start=) skips it unless it is ?start=region.
      const country = savedCountry();
      const [ack, server] = await Promise.all([ackStatus(country, getLang()), serverRegion()]);
      if (!live) return;
      setRegion(profileOf(ack?.region, server, country));
      let start: "country" | "ack" | null = null;
      if (!forced || forced === "region") {
        if (!country && !welcomed) start = "country";
        else if (ack && (ack.needed || (server === "ru_by" && !ack.accepted))) start = "ack";
        if (forced === "region") start = start ?? "country";
      }
      if (start) {
        setGate({ start, country, server, ack });
        afterRegion.current = after;
        after = "region";
      }
      afterSetup.current = after;
      let next: Screen = forced ?? after;
      // «Подготовка студии» first (it continues the installer): a packaged app without FFmpeg, once
      if (!forced && appInfo()?.packaged && flag(FLAGS.setupSeen) !== "1") {
        // decide only on the main process's answer: a slow first scan never shows the screen by mistake
        const c = await loadComponents(4000);
        if (c.loaded && c.available && !isUsable(c.byId.ffmpeg)) next = "setup";
      }
      // Settings › Общие › «При запуске»: «Последний проект» reopens it instead of Home (§5).
      if (!forced && next === "home" && flag(FLAGS.startScreen) === "last" && (await reopenLast())) next = "workspace";
      if (!live) return;
      setScreen(next);
      if (forced === "workspace" || next === "workspace") setHeld(false);
    })();
    const offLic = window.gargona.on("license", (s: LicenseStatus) => setLicence(s));
    const offHeads = window.gargona.on("heads", (h: HeadLite[]) => setHeads(h));
    void call<HeadLite[]>("heads.get").then((h) => {
      if (!live || !h) return;
      setHeads(h);
      // the Heads page on Home reads the editor store (the workspace keeps it fresh from the "heads" event)
      if (!getState().heads.length) setState({ heads: h as unknown as HeadInfo[] });
    });
    return () => {
      live = false;
      offLic();
      offHeads();
    };
  }, []);

  // The intro may reveal once the first screen has committed and the main thread is idle (two idle periods).
  useEffect(() => {
    if (screen === "boot" || ready) return;
    let a = 0;
    let b = 0;
    const idle = (cb: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(cb, { timeout: 400 }) : (globalThis.setTimeout(cb, 50) as unknown as number));
    a = idle(() => (b = idle(() => setReady(true))));
    return () => {
      cancelIdleCallback?.(a);
      cancelIdleCallback?.(b);
    };
  }, [screen, ready]);

  useEffect(() => {
    if (screen === "workspace" && flag(FLAGS.welcomed) === "1" && !flag("gargona.toured") && !startScreen()) startWorkspaceTour();
  }, [screen]);

  // Claude Desktop / Claude Code drive the editor while Home is open: show them working.
  const activity = useStore((s) => s.activity);
  const lastExternal = useRef(0);
  useEffect(() => {
    const e = activity[activity.length - 1];
    if (!e || e.source !== "claude" || e.at <= lastExternal.current) return;
    lastExternal.current = e.at;
    // reading (projects.list, heads.get, notes.list…) never pulls the creator off Home; a change does
    const changes = e.ok && (e.undoable === true || PULLS_TO_WORKSPACE.test(e.method));
    if (changes && screen === "home" && Date.now() - e.at < 10_000) setScreen("workspace");
  }, [activity, screen]);

  const onOpened = useCallback((r: OpenedProject) => {
    const intent = r.intent;
    // A new project opens in the layout its start mode asks for (§5.5: «Создание» for an idea or a
    // reference, «Монтаж» for footage); a reopened project gets the layout it was left in (App.tsx).
    if (intent?.layout) {
      const p = getState().prefs;
      const id = r.project?.id;
      setPrefs({ layout: intent.layout, ...(id ? { layoutByProject: { ...p.layoutByProject, [id]: intent.layout } } : {}) });
    }
    setScreen("workspace");
    if (!intent) return;
    // «Быстрый» (E10.1, ВЗ.5): the run starts in the engine and the brain makes the two drafts; the
    // workspace shows the Fast view (viewer, drafts, steps) because the project's mode is now "fast".
    if (intent.work === "fast") {
      // the run starts once the editor store has the opened project (never on a guessed delay); a link to a
      // video or a channel stays in the request (the Home prompt took it out of the words), so the brain
      // can study it as in «Про»; a start that cannot happen says so instead of leaving a Pro workspace
      const refs = intent.references?.length ? `\n\n${fm.t("fast.refs", { list: intent.references.map((x) => x.url).join("\n") })}` : "";
      void whenProject(r.project?.id).then(async (ready) => {
        const ok = ready && (await startFast({ prompt: `${intent.prompt || ""}${refs}`.trim(), format: intent.format }));
        if (!ok) oldToast(fm.t("fast.start.failed"), "error");
      });
      return;
    }
    const parts: string[] = [];
    if (intent.references?.length && intent.study) parts.push(studyPrompt(intent.references));
    if (intent.prompt) parts.push(intent.prompt);
    if (intent.templateId) parts.push(`Начни с шаблона «${intent.templateId}» (motion_templates / motion_from_template) и подстрой его под бриф.`);
    if (!parts.length) return;
    setPrefs({ voicesTab: "brain", voicesCollapsed: false });
    // «Режим План» (§5.6): Claude describes the plan first and changes nothing until the creator agrees.
    const plan = (intent.agentMode ?? "plan") === "plan";
    window.setTimeout(() => void brainSend(parts.join("\n\n"), { plan }), 300);
  }, []);

  const onLink = useCallback(
    (l: HomeLink) => {
      const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
      const server = (licence as any)?.server || "";
      switch (l) {
        case "settings":
          openSettings();
          return;
        case "connect-claude":
          openSettings("claude");
          return;
        case "activation":
          setScreen("activation");
          return;
        case "account":
          if (server) open(`${server}/app`);
          return;
        // Home sends these only while a project is open (otherwise they are Home pages):
        // the tab opens in the Claude island, or in its drawer when the island is a rail (narrow window)
        case "heads":
        case "references":
          setScreen("workspace");
          whenWorkspace(() => showClaudeTab(l === "heads" ? "heads" : "board"));
          return;
        case "palette":
          setScreen("workspace");
          requestPalette();
          return;
        case "help":
          setFlag(FLAGS.welcomed, null);
          setScreen("onboarding");
          return;
        case "channel":
          if (server) open(server);
          return;
        default:
          oldToast("Скоро в Gargona", "info");
      }
    },
    [licence],
  );

  const member: MemberCardData = useMemo(() => {
    const v = licence ? deriveLicenseView(licence) : null;
    return {
      name: licence?.holder?.name || user?.name || "",
      // no holder yet: no number (the card hides the «№» line)
      no: licence?.holder?.memberNo ? String(licence.holder.memberNo).padStart(4, "0") : "",
      since: licence?.holder?.memberSince ? Date.parse(licence.holder.memberSince) : Date.now(),
      // no licence on this device (the default while GARGONA_LICENSE_REQUIRED is unset): say so, never «Пробный · 0 дней»
      plan: !licence || !v || v.state === "none" ? { kind: "none", daysLeft: 0, share: 0 } : { kind: licence.plan === "pro" ? "pro" : "trial", daysLeft: v.daysLeft, share: v.share, until: v.until?.getTime() },
    };
  }, [licence, user]);

  const onStudyChannel = useCallback(async (ch: ChannelRef) => {
    setFlag(FLAGS.channel, ch.url);
    // A Telegram channel: warm the research cache now; Claude saves the Style DNA into a project later
    // (channel_style). A YouTube channel is only remembered: nothing is read from youtube.com (note 22).
    if (ch.kind === "telegram") await call("research.channelStyle", { source: ch.url, save: false });
  }, []);

  const onFinish = useCallback((r: OnboardingResult) => {
    setFlag(FLAGS.welcomed, "1");
    if (r.channel) setFlag(FLAGS.channel, r.channel.url);
    setScreen("home");
  }, []);

  const links = useMemo(() => activationLinks((licence as any)?.server || ""), [licence]);
  const prepare = () => setHeld(true);
  const handoff = () => setHeld(false);

  return (
    <UiRoot>
      <Guard>
        {screen === "workspace" && (
          <div className="shell-workspace" data-readonly={readOnly || undefined} inert={spiraUp || undefined}>
            <App />
          </div>
        )}
        {spiraUp && spira && <SpiraWindow key={spira.seq} open={spira.id} />}
        {screen === "setup" && (
          <Setup
            mode="boot"
            holdEntrance={held}
            // Gargona-Setup told the customer «the studio fetches its remaining tools by itself»: right after
            // that install the needed ones (FFmpeg, speech) start at once; later visits wait for a click
            autoInstall={appInfo()?.fromInstaller ? RECOMMENDED : undefined}
            onDone={() => {
              setFlag(FLAGS.setupSeen, "1");
              setScreen(afterSetup.current);
            }}
          />
        )}
        {screen === "home" && (
          <Home
            onOpened={onOpened}
            onLink={onLink}
            user={user ? { name: user.name } : undefined}
            licence={licenceInfo(licence)}
            heads={heads}
            claudeReady={claudeReady}
            onPickFolder={() => window.gargona.dialog.openFolder?.() ?? Promise.resolve(null)}
            holdEntrance={held}
            renderHeads={({ ask }) => <Heads onAsk={ask} />}
            topBarExtra={<SetupStatus onOpenComponents={() => openSettings("components")} onOpenAbout={() => openSettings("about")} />}
            notice={<FfmpegNotice onInstall={() => openSetup({ autoInstall: ["ffmpeg"] })} />}
          />
        )}
        {screen === "onboarding" && (
          <Onboarding
            member={member}
            checkClaude={checkClaude}
            connectDesktop={async () => {
              const r = await window.gargona.installClaudeDesktop();
              return { ok: r.ok, message: r.message };
            }}
            loginClaude={() => window.gargona.brain.login()}
            claudeInstall={comps.available ? { info: comps.byId.claude, start: () => void installComponent("claude"), cancel: () => void cancelComponent("claude") } : undefined}
            heads={loadHeads}
            onStudyChannel={onStudyChannel}
            onFinish={onFinish}
            initialChannel={flag(FLAGS.channel) || undefined}
            region={region}
            onChooseCloudBrain={chooseCloudBrain}
            brainChoice={brainChoice()}
          />
        )}
        {screen === "region" && gate && (
          <RegionGate
            start={gate.start}
            country={gate.country}
            serverRegion={gate.server}
            initialAck={gate.start === "ack" ? gate.ack : null}
            declare={declareCountry}
            ackStatus={(c) => ackStatus(c, getLang())}
            acknowledge={acknowledge}
            onDone={(r) => {
              setRegion(r.region);
              setGate(null);
              setScreen(afterRegion.current);
            }}
          />
        )}
        {screen === "activation" && (
          <Activation
            client={licenseClient}
            links={links}
            initialStatus={licence}
            onDone={(s) => {
              setLicence(s);
              setReadOnly(false);
              setScreen(welcomed ? "home" : "onboarding");
            }}
            onReadOnly={() => {
              setReadOnly(true);
              setScreen("home");
            }}
          />
        )}
        {screen === "home" && showSettings && <SettingsDialog />}
        {/* once after a build that downloaded YouTube videos (note 22 §4.9) */}
        {(screen === "home" || screen === "workspace") && <WhatsNewDialog />}
        {overlay && <Setup key={overlay.seq} mode="overlay" autoInstall={overlay.autoInstall} onDone={closeSetup} />}
        <FfmpegNeeded onExport={() => setState({ showExport: true })} />
      </Guard>
      {/* toasts raised anywhere (Home included) show at once; the ids already shown are module-level */}
      <ToastBridge />
      {/* E19.8: the product-events consent at the beta entry; the interface's own events */}
      <BetaConsentHost active={screen === "home" || screen === "workspace"} />
      {/* E6.2: another client's Cloud generation waits for the creator's yes (cloud.confirm) */}
      <CloudConfirmHost />
      {/* sprint 5a: a paid Узел of a running Спира waits for the person's yes (spira.approve) */}
      <SpiraAskHost />
      {screen === "workspace" && <CoachTourHost tours={TOURS} />}
      <Intro full={full} ready={ready} onPrepare={prepare} onHandoff={handoff} />
    </UiRoot>
  );
}
