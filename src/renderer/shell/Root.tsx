// The window's root (DESIGN §5): boot intro → activation (when a licence is required) → onboarding
// (first run) → Home ⇄ the project workspace. The workspace is the editor (App.tsx); Home, onboarding,
// activation and the intro come from the «Взгляд» shell in src/renderer-next.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import App from "../App";
import SettingsDialog from "../components/SettingsDialog";
import { brainSend } from "../brain";
import { getState, setPrefs, setState, toast as oldToast, useStore } from "../store";
import { UiRoot, getResolvedTheme, setUiPrefs, startThemeSync, useResolvedTheme } from "../../renderer-next";
import { Intro, dismissBootIntro } from "../../renderer-next/intro";
import { Home, type HeadLite, type HomeLink, type LicenceInfo, type OpenedProject } from "../../renderer-next/home";
import { Onboarding, type ChannelRef, type ClaudeStatus, type MemberCardData, type OnboardingHead, type OnboardingResult } from "../../renderer-next/onboarding";
import { Activation, createRpcLicenseClient, deriveLicenseView, isLicensed, type ActivationLinks, type LicenseStatus } from "../../renderer-next/activation";
import { FLAGS, flag, setFlag, setScreen, useScreen, type Screen } from "./nav";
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
  const code: ClaudeStatus["code"] = !st?.cliPath ? { state: "missing" } : st.authError ? { state: "signin", version: st.cliVersion, path: st.cliPath } : { state: "found", version: st.cliVersion, path: st.cliPath };
  const registered = !!inst?.locations?.some((l) => l.kind !== "claude-code" && l.registered);
  const desktop: ClaudeStatus["desktop"] = { state: inst?.desktopInstalled ? (registered ? "connected" : "available") : "missing" };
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

/** «Режим План» (§5.6): Claude describes the plan first and changes nothing until the creator agrees. */
const PLAN_PREFIX = "Режим «План»: сначала коротко опиши план по шагам и ничего не меняй в проекте, пока я не скажу «Запускай».\n\n";

function studyPrompt(refs: { url: string; handle: string }[]): string {
  return refs.map((r) => `Изучи стиль ${r.handle || r.url} (${r.url}) через channel_style и сохрани Style DNA в проект: возьми принципы, не копируй.`).join("\n");
}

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
  return q === "workspace" || q === "home" || q === "onboarding" || q === "activation" ? q : null;
}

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
  const full = useRef(!welcomed).current;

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
      let next: Screen = forced ?? (lic?.required && !isLicensed(lic) ? "activation" : !welcomed ? "onboarding" : "home");
      // Settings › Общие › «При запуске»: «Последний проект» reopens it instead of Home (§5).
      if (!forced && next === "home" && flag(FLAGS.startScreen) === "last" && (await reopenLast())) next = "workspace";
      if (!live) return;
      setScreen(next);
      if (forced === "workspace" || next === "workspace") setHeld(false);
    })();
    const offLic = window.gargona.on("license", (s: LicenseStatus) => setLicence(s));
    const offHeads = window.gargona.on("heads", (h: HeadLite[]) => setHeads(h));
    void call<HeadLite[]>("heads.get").then((h) => live && h && setHeads(h));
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

  // Claude Desktop / Claude Code drive the editor while Home is open: show them working.
  const activity = useStore((s) => s.activity);
  const lastExternal = useRef(0);
  useEffect(() => {
    const e = activity[activity.length - 1];
    if (!e || e.source !== "claude" || e.at <= lastExternal.current) return;
    lastExternal.current = e.at;
    if (screen === "home" && Date.now() - e.at < 10_000) setScreen("workspace");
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
    const parts: string[] = [];
    if (intent.references?.length && intent.study) parts.push(studyPrompt(intent.references));
    if (intent.prompt) parts.push(intent.prompt);
    if (intent.templateId) parts.push(`Начни с шаблона «${intent.templateId}» (motion_templates / motion_from_template) и подстрой его под бриф.`);
    if (!parts.length) return;
    setPrefs({ voicesTab: "brain", voicesCollapsed: false });
    const plan = (intent.agentMode ?? "plan") === "plan";
    window.setTimeout(() => void brainSend((plan ? PLAN_PREFIX : "") + parts.join("\n\n")), 300);
  }, []);

  const onLink = useCallback(
    (l: HomeLink) => {
      const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
      const server = (licence as any)?.server || "";
      switch (l) {
        case "settings":
        case "connect-claude":
          setState({ showSettings: true });
          return;
        case "activation":
          setScreen("activation");
          return;
        case "account":
          if (server) open(`${server}/app`);
          return;
        case "heads":
          setPrefs({ voicesTab: "heads", voicesCollapsed: false });
          setScreen("workspace");
          return;
        case "references":
          setPrefs({ voicesTab: "board", voicesCollapsed: false });
          setScreen("workspace");
          return;
        case "palette":
          setScreen("workspace");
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
      no: licence?.holder?.memberNo ? String(licence.holder.memberNo).padStart(4, "0") : "—",
      since: licence?.holder?.memberSince ? Date.parse(licence.holder.memberSince) : Date.now(),
      plan: { kind: licence?.plan === "pro" ? "pro" : "trial", daysLeft: v?.daysLeft ?? 0, share: v?.share ?? 0, until: v?.until?.getTime() },
    };
  }, [licence, user]);

  const onStudyChannel = useCallback(async (ch: ChannelRef) => {
    setFlag(FLAGS.channel, ch.url);
    // Warm the research cache now; Claude saves the Style DNA into a project later (channel_style).
    await call("research.channelStyle", { source: ch.url, save: false });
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
          <div className="shell-workspace" data-readonly={readOnly || undefined}>
            <App />
          </div>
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
            heads={loadHeads}
            onStudyChannel={onStudyChannel}
            onFinish={onFinish}
            initialChannel={flag(FLAGS.channel) || undefined}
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
      </Guard>
      <Intro full={full} ready={ready} onPrepare={prepare} onHandoff={handoff} />
    </UiRoot>
  );
}
