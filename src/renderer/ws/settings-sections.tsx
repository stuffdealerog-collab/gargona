// Settings sections (DESIGN §5.12). Every change applies live; there is no Save button.
//   Общие · Внешний вид · Claude · Монтаж · Проект · Головы · Горячие клавиши · Подписка · О программе
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Button,
  Icon,
  LANG_LABEL,
  Lockup,
  Pill,
  Segmented,
  Select,
  Shortcut,
  Switch,
  TextArea,
  TextField,
  detectLang,
  fmt,
  setUiPrefs,
  toast as uiToast,
  useLang,
  useResolvedTheme,
  useT,
  useUiPrefs,
  withThemeReveal,
  type IconName,
  type PillTone,
} from "../../renderer-next";
import { SubscriptionSettings, createRpcLicenseClient, type ActivationLinks, type LicenseStatus } from "../../renderer-next/activation";
import { onbMessages } from "../../renderer-next/onboarding";
import { STUDIO_INSTRUCTIONS_MAX, brainLogin, getStudioInstructions, setStudioInstructions, useBrain, useStudioInstructions } from "../brain";
import { DEFAULT_FILLERS, getState, rpc, setPrefs, setState, useStore, type HeadInfo, type Prefs } from "../store";
import { FLAGS, setFlag, setScreen } from "../shell/nav";
import { pm, sm } from "./dialogs.messages";
import { saveTextFile } from "./export-model";
import { replayIntro } from "./settings-intro";
import { SHORTCUTS, SHORTCUT_GROUPS } from "./settings-shortcuts";
import { fmtPro, setTimeMode, timeMode } from "./time";

export type SettingsSection = "general" | "appearance" | "claude" | "editing" | "project" | "heads" | "shortcuts" | "subscription" | "about";

export const SECTION_ICON: Record<SettingsSection, IconName> = {
  general: "settings",
  appearance: "contrast",
  claude: "coil",
  editing: "scissors",
  project: "film",
  heads: "heads",
  shortcuts: "keyboard",
  subscription: "card",
  about: "info",
};

// ---------------------------------------------------------------- local prefs (localStorage)

/**
 * Keys other streams read: the shell (start screen, lights), the editor (speech language, pause).
 * Studio instructions go through brain.ts (setStudioInstructions); the frame glow is prefs.frameGlow.
 */
export const LOCAL_KEYS = {
  startScreen: "gargona.startScreen",
  lightsDown: "gargona.lightsDown",
  speechLanguage: "gargona.defaultSpeechLanguage",
  silenceMin: "gargona.silenceMin",
} as const;

function readLocal(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the setting lasts for this session */
  }
  // Same-window listeners (the shell, the Brain) hear about it without polling.
  window.dispatchEvent(new CustomEvent("gargona:local-pref", { detail: { key, value } }));
}

function useLocalPref(key: string, fallback: string): [string, (v: string) => void] {
  const [v, setV] = useState(() => readLocal(key, fallback));
  return [
    v,
    (next: string) => {
      setV(next);
      writeLocal(key, next);
    },
  ];
}

/** Seconds of silence the auto-cut removes (palette, Brain). */
export function silenceMinSeconds(): number {
  const n = Number(readLocal(LOCAL_KEYS.silenceMin, "0.6"));
  return Number.isFinite(n) && n > 0 ? n : 0.6;
}

/** Default speech language for transcription when the project has none ("" = detect). */
export function defaultSpeechLanguage(): string {
  return readLocal(LOCAL_KEYS.speechLanguage, "");
}

// ---------------------------------------------------------------- building blocks

function Head({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <header className="set-head">
      <h2 className="set-title">{title}</h2>
      {sub && <p className="set-sub">{sub}</p>}
    </header>
  );
}

function Group({ label, children }: { label?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group">
      {label && <h3 className="set-group-label">{label}</h3>}
      <div className="set-card">{children}</div>
    </section>
  );
}

function Row({ label, hint, children, stack, labelId, field }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; stack?: boolean; labelId?: string; field?: string }) {
  return (
    <div className="set-row" data-stack={stack || undefined} data-inspector-field={field}>
      <div className="set-row-text">
        <div className="set-row-label" id={labelId}>
          {label}
        </div>
        {hint && <div className="set-row-hint">{hint}</div>}
      </div>
      {children !== undefined && <div className="set-row-control">{children}</div>}
    </div>
  );
}

/** A switch row: the whole row is the label, the switch sits on the right. */
function SwitchRow({ label, hint, checked, onChange, field }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; field?: string }) {
  const id = useId();
  return (
    <Row label={<label htmlFor={id}>{label}</label>} hint={hint} field={field}>
      <Switch id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

// ---------------------------------------------------------------- Общие

export function GeneralSection() {
  const t = useT();
  const ts = sm.useT();
  const ui = useUiPrefs();
  useLang();
  const [start, setStart] = useLocalPref(LOCAL_KEYS.startScreen, "home");
  const [root, setRoot] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void rpc<{ root: string } | string>("projects.root", {}, { silent: true }).then((r) => live && setRoot(typeof r === "string" ? r : r?.root || null));
    return () => {
      live = false;
    };
  }, []);
  const changeRoot = async () => {
    const dir = await window.gargona.dialog.openFolder?.(root || undefined);
    if (!dir) return;
    const r = await rpc<{ root: string }>("projects.root", { root: dir });
    if (r?.root) {
      setRoot(r.root);
      uiToast({ tone: "ok", text: ts("folder.changed", { path: r.root }) });
    }
  };
  const auto = LANG_LABEL[detectLang()];
  return (
    <>
      <Head title={ts("nav.general")} sub={ts("live")} />
      <Group>
        <Row label={t("settings.language")} hint={ts("lang.hint")}>
          <Select
            label={t("settings.language")}
            className="set-select"
            value={ui.lang}
            onChange={(v) => setUiPrefs({ lang: v })}
            options={[
              { value: "auto", label: ts("lang.autoNow", { lang: auto }) },
              { value: "ru", label: LANG_LABEL.ru },
              { value: "uz", label: LANG_LABEL.uz },
              { value: "en", label: LANG_LABEL.en },
            ]}
          />
        </Row>
        <Row label={ts("start")} hint={ts("start.hint")}>
          <Segmented
            label={ts("start")}
            value={start === "last" ? "last" : "home"}
            onChange={(v) => setStart(v)}
            options={[
              { value: "home", label: ts("start.home") },
              { value: "last", label: ts("start.last") },
            ]}
          />
        </Row>
        <Row label={ts("folder")} hint={root ? <span className="set-path" title={root}>{root}</span> : ts("folder.hint")}>
          <div className="set-inline">
            {root && <Button size="s" variant="ghost" icon="folder" onClick={() => void window.gargona.showItem(root)}>{t("common.open")}</Button>}
            {window.gargona.dialog.openFolder && (
              <Button size="s" onClick={() => void changeRoot()}>
                {ts("folder.change")}
              </Button>
            )}
          </div>
        </Row>
        <Row label={ts("autosave")} hint={ts("autosave.hint")}>
          <Pill tone="ok">{ts("autosave.on")}</Pill>
        </Row>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- Внешний вид

export function AppearanceSection() {
  const t = useT();
  const ts = sm.useT();
  const ui = useUiPrefs();
  const resolved = useResolvedTheme();
  const tints = useStore((s) => s.prefs.tints);
  // The viewer reads prefs.frameGlow (ws/viewer-glow.tsx); it draws only in the dark theme at normal contrast.
  const glow = useStore((s) => (s.prefs as { frameGlow?: boolean }).frameGlow !== false);
  const glowShown = resolved.theme === "dark" && resolved.contrast === "normal";
  const [lights, setLights] = useLocalPref(LOCAL_KEYS.lightsDown, "1");
  const osMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const osGlass = typeof matchMedia === "function" && matchMedia("(prefers-reduced-transparency: reduce)").matches;
  return (
    <>
      <Head title={ts("nav.appearance")} sub={ts("live")} />
      <Group>
        <Row label={t("settings.theme")} hint={ts("theme.hint")} field="theme">
          <Segmented
            label={t("settings.theme")}
            value={ui.theme}
            onChange={(v, at) => withThemeReveal(() => setUiPrefs({ theme: v }), at)}
            options={[
              { value: "dark", label: t("theme.dark"), icon: "moon" },
              { value: "light", label: t("theme.light"), icon: "sun" },
              { value: "system", label: t("theme.system"), icon: "monitor" },
            ]}
          />
        </Row>
        <Row label={t("settings.contrast")} hint={ts("contrast.hint")} field="contrast">
          <Segmented
            label={t("settings.contrast")}
            value={ui.contrast}
            onChange={(v) => {
              setUiPrefs({ contrast: v });
              setPrefs({ hair: v === "focus" ? "subtle" : "strong" });
            }}
            options={[
              { value: "normal", label: t("contrast.normal") },
              { value: "high", label: t("contrast.high") },
              { value: "focus", label: t("contrast.focus") },
            ]}
          />
        </Row>
        <Row label={t("settings.density")} hint={ts("density.hint")} field="density">
          <Segmented
            label={t("settings.density")}
            value={ui.density}
            onChange={(v) => {
              setUiPrefs({ density: v });
              setPrefs({ density: v });
            }}
            options={[
              { value: "s", label: t("density.s") },
              { value: "m", label: t("density.m") },
              { value: "l", label: t("density.l") },
            ]}
          />
        </Row>
      </Group>
      <Group>
        <SwitchRow
          label={t("motion.reduce")}
          hint={ui.motion === "system" && osMotion ? `${ts("motion.hint")} · ${ts("motion.os")}` : ts("motion.hint")}
          checked={resolved.motion === "reduce"}
          onChange={(on) => setUiPrefs({ motion: on ? "reduce" : osMotion ? "full" : "system" })}
        />
        <SwitchRow
          label={t("transparency.reduce")}
          hint={ui.transparency === "system" && osGlass ? `${ts("transparency.hint")} · ${ts("motion.os")}` : ts("transparency.hint")}
          checked={resolved.transparency === "reduce"}
          onChange={(on) => setUiPrefs({ transparency: on ? "reduce" : osGlass ? "full" : "system" })}
        />
      </Group>
      <Group>
        <SwitchRow label={ts("glow")} hint={glowShown ? ts("glow.hint") : `${ts("glow.hint")} · ${ts("glow.dark")}`} checked={glow} onChange={(on) => setPrefs({ frameGlow: on } as Partial<Prefs>)} />
        <SwitchRow label={ts("lights")} hint={ts("lights.hint")} checked={lights !== "0"} onChange={(on) => setLights(on ? "1" : "0")} />
        <SwitchRow label={ts("tints")} hint={ts("tints.hint")} checked={tints === "on"} onChange={(on) => setPrefs({ tints: on ? "on" : "off" })} />
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- Claude

interface CodeStatus {
  cliPath: string | null;
  cliVersion: string | null;
  authError: string | null;
}

type InstallStatus = Awaited<ReturnType<GargonaAPI["installStatus"]>>;

function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  // ok / warn / danger pills carry their own 6 px dot (§4.5); neutral gets one too
  return (
    <Pill tone={tone} data-dot={tone === "neutral" ? "" : undefined} className="set-status">
      {children}
    </Pill>
  );
}

function ConnectionGroup() {
  const t = useT();
  const ts = sm.useT();
  const brainCli = useBrain((s) => s.cliPath);
  const brainAuth = useBrain((s) => s.authError);
  const signingIn = useBrain((s) => s.signingIn);
  const [code, setCode] = useState<CodeStatus | null>(null);
  const [inst, setInst] = useState<InstallStatus | null>(() => (getState().install as InstallStatus | null) ?? null);
  const [busy, setBusy] = useState<"" | "check" | "install" | "restart">("");
  const [restart, setRestart] = useState<"" | "offer" | "ask">("");

  const check = async () => {
    setBusy("check");
    try {
      const [st, is] = await Promise.all([window.gargona.brain.status().catch(() => null), window.gargona.installStatus().catch(() => null)]);
      if (st) setCode({ cliPath: st.cliPath, cliVersion: st.cliVersion, authError: st.authError });
      if (is) {
        setInst(is);
        setState({ install: is });
      }
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    void check();
  }, []);

  const cli = code?.cliPath ?? brainCli;
  const auth = brainAuth ?? code?.authError ?? null;
  const codeState: "found" | "signin" | "missing" | "unknown" = !code && !brainCli ? "unknown" : !cli ? "missing" : auth ? "signin" : "found";
  const registered = !!inst?.locations?.some((l) => l.kind !== "claude-code" && l.registered);
  const desktop: "connected" | "available" | "missing" | "unknown" = !inst ? "unknown" : !inst.desktopInstalled ? "missing" : registered ? "connected" : "available";

  const install = async () => {
    setBusy("install");
    try {
      const r = await window.gargona.installClaudeDesktop();
      uiToast({ tone: r.ok ? "ok" : "error", text: r.message });
      if (r.ok && r.claudeRunning) setRestart("offer");
      const is = await window.gargona.installStatus();
      setInst(is);
      setState({ install: is });
    } catch (e) {
      uiToast({ tone: "error", text: String((e as Error)?.message || e) });
    } finally {
      setBusy("");
    }
  };
  const doRestart = async () => {
    setBusy("restart");
    try {
      const r = await window.gargona.restartClaudeDesktop();
      uiToast({ tone: r.ok ? "ok" : "error", text: r.message });
      setRestart("");
    } finally {
      setBusy("");
    }
  };

  return (
    <Group label={ts("connection")}>
      <Row label="Claude Code" hint={codeState === "missing" ? ts("code.hint.missing") : ts("code.hint.found")}>
        <div className="set-inline">
          {codeState === "found" && <StatusPill tone="ok">{code?.cliVersion ? ts("code.found", { v: code.cliVersion.replace(/\s*\(.*\)\s*$/, "") }) : ts("code.foundNoVersion")}</StatusPill>}
          {codeState === "signin" && (
            <>
              <StatusPill tone="warn">{ts("code.signin")}</StatusPill>
              <Button size="s" variant="primary" loading={signingIn} onClick={() => void brainLogin()}>
                {ts("code.login")}
              </Button>
            </>
          )}
          {codeState === "missing" && <StatusPill tone="danger">{ts("code.missing")}</StatusPill>}
          {codeState !== "found" && (
            <Button size="s" variant="ghost" icon="refresh" loading={busy === "check"} onClick={() => void check()}>
              {ts("code.recheck")}
            </Button>
          )}
        </div>
      </Row>
      <Row label="Claude Desktop" hint={restart === "ask" ? ts("desktop.restart.ask") : restart === "offer" ? ts("desktop.restart.hint") : ts("desktop.hint")}>
        <div className="set-inline">
          {restart === "ask" ? (
            <>
              <Button size="s" onClick={() => setRestart("offer")}>
                {t("common.cancel")}
              </Button>
              <Button size="s" variant="primary" loading={busy === "restart"} onClick={() => void doRestart()}>
                {ts("desktop.restart.do")}
              </Button>
            </>
          ) : restart === "offer" ? (
            <Button size="s" variant="primary" icon="refresh" onClick={() => setRestart("ask")}>
              {ts("desktop.restart")}
            </Button>
          ) : (
            <>
              {desktop === "connected" && <StatusPill tone="ok">{ts("desktop.connected")}</StatusPill>}
              {desktop === "available" && <StatusPill tone="warn">{ts("desktop.available")}</StatusPill>}
              {desktop === "missing" && <StatusPill tone="neutral">{ts("desktop.missing")}</StatusPill>}
              {desktop === "available" && (
                <Button size="s" variant="primary" loading={busy === "install"} onClick={() => void install()}>
                  {ts("desktop.connect")}
                </Button>
              )}
              {desktop === "connected" && (
                <Button size="s" variant="ghost" icon="refresh" loading={busy === "install"} onClick={() => void install()}>
                  {ts("desktop.repair")}
                </Button>
              )}
            </>
          )}
        </div>
      </Row>
    </Group>
  );
}

/**
 * «Инструкции студии»: the same text as the Brain's ⋯ menu. brain.ts keeps it, sends it with every
 * request and caps it at STUDIO_INSTRUCTIONS_MAX. Saved as you type; closing mid-word keeps it.
 */
function InstructionsRow() {
  const t = useT();
  const ts = sm.useT();
  const lang = useLang();
  const stored = useStudioInstructions();
  const [text, setText] = useState(stored);
  const [saved, setSaved] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();
  const latest = useRef(text);
  latest.current = text;
  /** Writes through brain.ts when the text differs from what is stored; true when it wrote. */
  const save = (v: string) => {
    window.clearTimeout(timer.current);
    if (getStudioInstructions() === v.replace(/s+$/, "").slice(0, STUDIO_INSTRUCTIONS_MAX)) return false;
    setStudioInstructions(v);
    return true;
  };
  // Changed elsewhere (the Brain's ⋯ menu) while this field is not being typed in: follow it.
  useEffect(() => {
    if (document.activeElement?.id !== id) setText(stored);
  }, [stored, id]);
  useEffect(() => () => void save(latest.current), []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (raw: string) => {
    const v = raw.slice(0, STUDIO_INSTRUCTIONS_MAX);
    setText(v);
    setSaved(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      save(v);
      setSaved(true);
    }, 400);
  };
  const near = text.length >= STUDIO_INSTRUCTIONS_MAX * 0.8;
  return (
    <Row
      stack
      label={<label htmlFor={id}>{t("brain.instructions")}</label>}
      hint={
        <>
          {ts("instructions.hint")}
          {near && <span className="set-count g-num"> · {ts("instructions.count", { n: fmt.formatNumber(lang, text.length), max: fmt.formatNumber(lang, STUDIO_INSTRUCTIONS_MAX) })}</span>}
          {saved && <span className="set-saved"> · {ts("instructions.saved")}</span>}
        </>
      }
    >
      <TextArea
        id={id}
        agent
        value={text}
        maxLength={STUDIO_INSTRUCTIONS_MAX}
        placeholder={ts("instructions.ph")}
        onChange={(e) => change(e.target.value)}
        onBlur={() => {
          if (save(text)) setSaved(true);
        }}
      />
    </Row>
  );
}

export function ClaudeSection() {
  const t = useT();
  const ts = sm.useT();
  const prefs = useStore((s) => s.prefs);
  const models = useBrain((s) => s.models);
  const list = models.length ? models : [{ value: "", label: ts("model.default"), effort: true, effortLevels: [] as string[] }];
  const cur = list.find((m) => m.value === prefs.model);
  const options = cur || !prefs.model ? list : [...list, { value: prefs.model, label: prefs.model, effort: true, effortLevels: [] as string[] }];
  const nameOf = (m: { value: string; label: string; resolved?: string }) => {
    if (m.value) return m.label;
    const same = list.find((x) => x.value && (x as { resolved?: string }).resolved && (x as { resolved?: string }).resolved === m.resolved);
    return same ? ts("model.defaultIs", { m: same.label }) : ts("model.default");
  };
  const levels = cur?.effortLevels?.length ? cur.effortLevels : ["low", "medium", "high", "xhigh", "max"];
  const effortOk = !cur || cur.effort;
  const effortKey = (l: string) => (["low", "medium", "high", "xhigh", "max"].includes(l) ? ts(`effort.${l as "low"}`) : l);
  const presence = prefs.presence === "auto" ? "snake" : prefs.presence;
  return (
    <>
      <Head title="Claude" sub={ts("live")} />
      <ConnectionGroup />
      <Group>
        <Row label={ts("model")} hint={ts("model.hint")}>
          <Select label={ts("model")} className="set-select" value={prefs.model} onChange={(v) => setPrefs({ model: v })} options={options.map((m) => ({ value: m.value, label: nameOf(m) }))} />
        </Row>
        {effortOk && (
          <Row label={ts("effort")} hint={ts("effort.hint")}>
            <Select
              label={ts("effort")}
              className="set-select"
              value={levels.includes(prefs.effort) ? prefs.effort : ""}
              onChange={(v) => setPrefs({ effort: v as typeof prefs.effort })}
              options={[{ value: "", label: ts("effort.auto") }, ...levels.map((l) => ({ value: l, label: effortKey(l) }))]}
            />
          </Row>
        )}
        <Row label={ts("mode")} hint={ts("mode.hint")}>
          <Segmented
            label={ts("mode")}
            value={prefs.agentMode}
            onChange={(v) => setPrefs({ agentMode: v })}
            options={[
              { value: "plan", label: t("brain.mode.plan"), icon: "plan" },
              { value: "do", label: t("brain.mode.do"), icon: "doMode" },
            ]}
          />
        </Row>
        <Row
          label={ts("autonomy")}
          hint={
            <>
              {prefs.autonomy === "full" ? ts("autonomy.hint.full") : ts("autonomy.hint.studio")}
              <br />
              {ts("autonomy.never")}
            </>
          }
        >
          <Segmented
            label={ts("autonomy")}
            value={prefs.autonomy}
            onChange={(v) => setPrefs({ autonomy: v })}
            options={[
              { value: "studio", label: ts("autonomy.studio") },
              { value: "full", label: ts("autonomy.full") },
            ]}
          />
        </Row>
        <InstructionsRow />
      </Group>
      <Group>
        <Row label={ts("presence")} hint={`${ts("presence.hint")}. ${ts("presence.reduced")}`}>
          <Segmented
            label={ts("presence")}
            value={presence}
            onChange={(v) => setPrefs({ presence: v === "snake" ? "auto" : v })}
            options={[
              { value: "snake", label: t("presence.snake") },
              { value: "cursor", label: t("presence.cursor") },
              { value: "highlights", label: t("presence.highlights") },
              { value: "off", label: t("presence.off") },
            ]}
          />
        </Row>
        <Row label={ts("tempo")}>
          <Segmented
            label={ts("tempo")}
            value={prefs.presenceTempo}
            onChange={(v) => setPrefs({ presenceTempo: v })}
            options={[
              { value: "calm", label: ts("tempo.calm") },
              { value: "normal", label: ts("tempo.normal") },
              { value: "fast", label: ts("tempo.fast") },
            ]}
          />
        </Row>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- Монтаж

function FillersRow() {
  const ts = sm.useT();
  const fillers = useStore((s) => s.prefs.fillers);
  const [text, setText] = useState(fillers);
  const id = useId();
  useEffect(() => setText(fillers), [fillers]);
  const commit = (raw = text) => {
    const v = raw
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean)
      .join(", ");
    if (v && v !== getState().prefs.fillers) setPrefs({ fillers: v });
  };
  // Closing the sheet (Esc, ✕) while typing keeps what was typed: there is no Save button.
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => () => commit(latest.current), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Row
      stack
      label={<label htmlFor={id}>{ts("fillers")}</label>}
      hint={
        <>
          {ts("fillers.hint")}{" "}
          {fillers !== DEFAULT_FILLERS && (
            <button type="button" className="g-link set-link" onClick={() => setPrefs({ fillers: DEFAULT_FILLERS })}>
              {ts("fillers.reset")}
            </button>
          )}
        </>
      }
    >
      <TextField
        id={id}
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </Row>
  );
}

export function EditingSection() {
  const ts = sm.useT();
  const lang = useLang();
  const prefs = useStore((s) => s.prefs);
  const fps = useStore((s) => s.project?.fps || 30);
  const [speech, setSpeech] = useLocalPref(LOCAL_KEYS.speechLanguage, "");
  const [pause, setPause] = useLocalPref(LOCAL_KEYS.silenceMin, "0.6");
  const unit = useT()("unit.s");
  const sec = (v: number) => fmt.withUnit(lang, v, unit, 1);
  const human = fmt.formatTimeHuman(lang, 12.3);
  return (
    <>
      <Head title={ts("nav.editing")} sub={ts("live")} />
      <Group>
        <Row label={ts("time")} hint={ts("time.hint")} field="timecode">
          <Segmented
            label={ts("time.aria")}
            value={timeMode(prefs)}
            onChange={setTimeMode}
            options={[
              { value: "human", label: <>{ts("time.human")} <span className="set-seg-note g-num">{human}</span></> },
              { value: "pro", label: <>{ts("time.pro")} <span className="set-seg-note g-num">{fmtPro(12 + 8 / fps, fps)}</span></> },
            ]}
          />
        </Row>
        <FillersRow />
        <Row label={ts("speech")} hint={ts("speech.hint")}>
          <Select
            label={ts("speech")}
            className="set-select"
            value={speech}
            onChange={setSpeech}
            options={[
              { value: "", label: ts("speech.auto") },
              { value: "ru", label: LANG_LABEL.ru },
              { value: "uz", label: LANG_LABEL.uz },
              { value: "en", label: LANG_LABEL.en },
            ]}
          />
        </Row>
        <Row label={ts("pause")} hint={ts("pause.hint")}>
          <Segmented
            label={ts("pause")}
            value={["0.3", "0.6", "1", "1.5"].includes(pause) ? pause : "0.6"}
            onChange={setPause}
            options={["0.3", "0.6", "1", "1.5"].map((v) => ({ value: v, label: sec(Number(v)) }))}
          />
        </Row>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- Проект

const SIZES = [
  { w: 1920, h: 1080, k: "landscape" },
  { w: 1080, h: 1920, k: "portrait" },
  { w: 1080, h: 1080, k: "square" },
  { w: 3840, h: 2160, k: "4k" },
  { w: 1280, h: 720, k: "720" },
] as const;
const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

export function ProjectSection() {
  const ts = sm.useT();
  const project = useStore((s) => s.project);
  const [name, setName] = useState(project?.name || "");
  const nameId = useId();
  useEffect(() => setName(project?.name || ""), [project?.name]);
  if (!project) {
    return (
      <>
        <Head title={ts("project.title")} />
        <p className="set-empty">{ts("project.none")}</p>
      </>
    );
  }
  const size = `${project.width}x${project.height}`;
  const known = SIZES.some((s) => `${s.w}x${s.h}` === size);
  const sizeOptions = [
    ...SIZES.map((s) => ({ value: `${s.w}x${s.h}`, label: ts(`project.size.${s.k}`, { size: `${s.w}×${s.h}` }) })),
    ...(known ? [] : [{ value: size, label: ts("project.size.custom", { size: `${project.width}×${project.height}` }) }]),
  ];
  const fpsOptions = [...FPS, ...(FPS.includes(project.fps) ? [] : [project.fps])].map((f) => ({ value: String(f), label: ts("project.fps.value", { n: f }) }));
  const commitName = () => {
    const n = name.trim();
    if (n && n !== project.name) void rpc("project.settings", { name: n });
    else setName(project.name);
  };
  return (
    <>
      <Head title={ts("project.title")} sub={ts("project.sub", { name: project.name })} />
      <Group>
        <Row label={<label htmlFor={nameId}>{ts("project.name")}</label>} field="name">
          <TextField
            id={nameId}
            className="set-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitName();
              } else if (e.key === "Escape" && name !== project.name) {
                e.stopPropagation();
                setName(project.name);
              }
            }}
          />
        </Row>
        <Row label={ts("project.size")} hint={ts("project.size.hint")} field="size">
          <Select
            label={ts("project.size")}
            className="set-select"
            value={size}
            onChange={(v) => {
              const [w, h] = v.split("x").map(Number);
              if (w !== project.width || h !== project.height) void rpc("project.settings", { width: w, height: h });
            }}
            options={sizeOptions}
          />
        </Row>
        <Row label={ts("project.fps")} field="fps">
          <Select label={ts("project.fps")} className="set-select" value={String(project.fps)} onChange={(v) => Number(v) !== project.fps && void rpc("project.settings", { fps: Number(v) })} options={fpsOptions} />
        </Row>
        <Row label={ts("project.speech")} hint={ts("project.speech.hint")} field="speechLanguage">
          <Select
            label={ts("project.speech")}
            className="set-select"
            value={project.speechLanguage || ""}
            onChange={(v) => void rpc("project.settings", { speechLanguage: v })}
            options={[
              { value: "", label: ts("speech.auto") },
              { value: "ru", label: LANG_LABEL.ru },
              { value: "uz", label: LANG_LABEL.uz },
              { value: "en", label: LANG_LABEL.en },
            ]}
          />
        </Row>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- Головы

const HEAD_ICON: Record<string, IconName> = {
  edit: "headEdit",
  motion: "headMotion",
  ears: "headEars",
  eyes: "headEyes",
  image: "headImage",
  video: "headVideo",
  voice: "headVoice",
  music: "headMusic",
  sounds: "headSounds",
  "3d": "head3d",
  research: "headResearch",
};

type HeadRow = HeadInfo & { kind?: string; blurb?: string };

export function HeadsSection({ onLeave }: { onLeave: () => void }) {
  const t = useT();
  const ts = sm.useT();
  const to = onbMessages.useT();
  const stored = useStore((s) => s.heads) as HeadRow[];
  const [heads, setHeads] = useState<HeadRow[]>(stored);
  useEffect(() => {
    if (stored.length) {
      setHeads(stored);
      return;
    }
    void rpc<HeadRow[]>("heads.get", {}, { silent: true }).then((h) => h && setHeads(h));
  }, [stored]);
  const shown = heads.filter((h) => h.source !== "suggested" || h.status !== "missing").slice(0, 8);
  const more = heads.length - shown.length;
  const nameOf = (h: HeadRow) => {
    if (h.source === "built-in" && ["edit", "motion", "ears", "eyes"].includes(h.id)) return to(`head.${h.id as "edit"}`);
    return h.label;
  };
  const descOf = (h: HeadRow) => {
    if (h.source === "built-in" && ["edit", "motion", "ears", "eyes"].includes(h.id)) return to(`head.${h.id as "edit"}.d`);
    const k = h.kind && ["image", "video", "voice", "music", "sounds", "3d", "research", "other"].includes(h.kind) ? h.kind : "other";
    return to(`kind.${k as "image"}`);
  };
  const state = (h: HeadRow): { tone: PillTone; text: string } => {
    if (h.status === "ready" || h.status === "connected" || h.status === "configured") return { tone: "ok", text: t("heads.state.connected") };
    if (h.status === "needs-auth") return { tone: "warn", text: t("heads.state.signin") };
    return { tone: "neutral", text: t("heads.state.off") };
  };
  return (
    <>
      <Head title={ts("nav.heads")} sub={ts("heads.sub")} />
      <Group>
        {shown.map((h) => {
          const st = state(h);
          return (
            <div key={h.id} className="set-head-row" data-head-id={h.id}>
              <span className="set-head-glyph" aria-hidden="true">
                <Icon name={HEAD_ICON[h.kind || h.id] || "heads"} size={16} />
              </span>
              <div className="set-row-text">
                <div className="set-row-label">
                  {nameOf(h)}
                  {h.source === "built-in" && <span className="set-tag">{ts("heads.builtin")}</span>}
                </div>
                <div className="set-row-hint">{descOf(h)}</div>
              </div>
              <StatusPill tone={st.tone}>{st.text}</StatusPill>
            </div>
          );
        })}
        {more > 0 && <div className="set-more">{ts("heads.more", { n: more })}</div>}
      </Group>
      <div className="set-actions">
        <Button
          variant="primary"
          icon="heads"
          onClick={() => {
            setPrefs({ voicesTab: "heads", voicesCollapsed: false });
            onLeave();
            if (!getState().project || document.querySelector(".app") === null) setScreen("workspace");
          }}
        >
          {ts("heads.open")}
        </Button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Горячие клавиши

export function ShortcutsSection() {
  const t = useT();
  const ts = sm.useT();
  const tp = pm.useT();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const rows = useMemo(() => {
    const label = tp as unknown as (k: string, p?: Record<string, string>) => string;
    return SHORTCUTS.map((s) => ({ ...s, text: s.layout ? label(s.label, { l: t(`layout.${s.layout}`) }) : label(s.label) })).filter(
      (s) => !query || s.text.toLowerCase().includes(query) || s.keys.some((k) => k.toLowerCase().replace(/\+/g, " ").includes(query.replace(/\+/g, " "))),
    );
  }, [query, tp, t]);
  return (
    <>
      <Head title={ts("nav.shortcuts")} sub={ts("keys.later")} />
      <TextField icon="search" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} placeholder={ts("keys.search")} aria-label={ts("keys.search")} className="set-search" />
      {SHORTCUT_GROUPS.map((g) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <Group key={g} label={tp(`keys.group.${g}`)}>
            {list.map((r) => (
              <div key={`${r.label}-${r.layout || ""}`} className="set-key-row">
                <span className="set-key-label">{r.text}</span>
                <span className="set-keys">
                  {r.keys.map((k, i) => (
                    <span key={k} className="set-key-alt">
                      {i > 0 && <span className="set-key-or">/</span>}
                      <Shortcut combo={k} />
                      {r.twice && <span className="set-key-or">{tp("keys.twice")}</span>}
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </Group>
        );
      })}
      {!rows.length && <p className="set-empty">{ts("keys.empty")}</p>}
    </>
  );
}

// ---------------------------------------------------------------- Подписка

const licenseClient = createRpcLicenseClient();

export function SubscriptionSection({ onLeave }: { onLeave: () => void }) {
  const [status, setStatus] = useState<(LicenseStatus & { server?: string }) | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void rpc<LicenseStatus & { server?: string }>("license.peek", {}, { silent: true }).then((s) => live && setStatus(s ?? null));
    return () => {
      live = false;
    };
  }, []);
  const links: ActivationLinks = useMemo(() => {
    const base = (status?.server || "").replace(/\/+$/, "");
    return { buy: `${base}/pricing`, account: `${base}/app`, support: { label: base.replace(/^https?:\/\//, "") + "/app/help", url: `${base}/app/help` } };
  }, [status?.server]);
  if (status === undefined) return <div className="set-loading" aria-busy="true" />;
  return (
    <SubscriptionSettings
      client={licenseClient}
      links={links}
      initialStatus={status}
      onSignedOut={() => {
        onLeave();
        setScreen("activation");
      }}
    />
  );
}

// ---------------------------------------------------------------- О программе

export function AboutSection({ onLeave }: { onLeave: () => void }) {
  const t = useT();
  const ts = sm.useT();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    void window.gargona.systemUser?.().then((u) => setVersion(u?.version || null)).catch(() => {});
  }, []);
  const saveLog = () => {
    const s = getState();
    const lines = [
      `Gargona ${version || ""} · ${new Date().toISOString()}`,
      `${navigator.userAgent}`,
      `screen ${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}`,
      `project: ${s.project ? `${s.project.name} · ${s.project.width}x${s.project.height} · ${s.project.fps} fps · ${s.project.media.length} media` : "—"}`,
      `exports: ${s.jobs.map((j) => `${j.status}/${j.preset}`).join(", ") || "—"}`,
      "",
      ...s.activity.slice(-200).map((a) => `${new Date(a.at).toISOString()} ${a.source}${a.client ? `/${a.client}` : ""} ${a.ok ? "ok " : "ERR"} ${a.method} · ${a.summary}`),
    ];
    saveTextFile(`gargona-log-${new Date().toISOString().slice(0, 10)}.txt`, lines.join("\n"));
  };
  return (
    <>
      <Head title={ts("nav.about")} />
      <div className="set-about">
        <Lockup size={30} tone="primary" />
        <div className="set-about-text">
          <p className="set-about-line">{t("brand.line")}</p>
          <p className="set-sub g-num">{version ? ts("about.version", { v: version }) : " "}</p>
        </div>
      </div>
      <Group>
        <Row label={ts("about.tour.label")} hint={ts("about.tour.hint")}>
          <Button
            size="s"
            icon="learn"
            aria-label={ts("about.tour")}
            onClick={() => {
              setFlag(FLAGS.welcomed, null);
              onLeave();
              setScreen("onboarding");
            }}
          >
            {ts("about.tour.do")}
          </Button>
        </Row>
        <Row label={ts("about.intro.label")} hint={ts("about.intro.hint")}>
          <Button
            size="s"
            icon="play"
            aria-label={ts("about.intro")}
            onClick={() => {
              onLeave();
              window.setTimeout(replayIntro, 120);
            }}
          >
            {ts("about.intro.do")}
          </Button>
        </Row>
        <Row label={ts("about.log.label")} hint={ts("about.log.hint")}>
          <Button size="s" icon="download" aria-label={ts("about.log")} onClick={saveLog}>
            {t("common.save")}
          </Button>
        </Row>
      </Group>
      <Group label={ts("about.licences")}>
        <Row label={ts("about.made")} hint={ts("about.licences.text")} />
      </Group>
    </>
  );
}
