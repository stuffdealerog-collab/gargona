// First-run onboarding (DESIGN §5.2): full window on --bg-0, a centred column, one input per step,
// the nest snake breathing above the title and reacting to what the step teaches. Seven steps:
//   welcome → language and theme → «Что вы снимаете?» → «Покажите ваш канал» (optional, starts a
//   background style study) → connect Claude (with the heads strip) → «Выделите — и спросите» (the
//   sample project: the snake edits a clip, the aha moment) → «Вы в студии» (member card).
// Steps cross-fade with a 12 px slide (--dur-scene, --ease-out); Enter = next, ← = back (Alt+← in
// fields), «Пропустить» (top right, not on the Claude step) jumps to the member card.
// All side effects go through props (types.ts), so the app wires real RPCs and the playground mocks.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { blinkMark, Mark, MemberCard, SlitEye, type CrownState, type EyeState } from "../brand";
import { HEAD_ICON, Icon, type IconName } from "../icons";
import { fmt, LANG_LABEL, LANGS, setLang, useLang, useT, type Lang } from "../i18n";
import { setUiPrefs, useUiPrefs, type ThemePref } from "../prefs";
import { isReducedMotion, withThemeReveal } from "../theme";
import { Button, Pill, Segmented, Shortcut, TextField, WaitElapsed } from "../ui";
import { Comet, errorText as setupErrorText, progressOf, setupMessages, sizeText, stageText, useSteppedProgress } from "../setup";
import { parseChannel } from "./channel";
import { onbMessages } from "./messages";
import { SampleStudio, type SamplePhase, type SampleStudioHandle } from "./SampleStudio";
import { SAMPLE_RESULT_SECONDS, SAMPLE_SECONDS } from "./sample";
import {
  DEFAULT_COMMANDS,
  INTERESTS,
  STEPS,
  type ChannelRef,
  type ClaudeInstall,
  type ClaudeStatus,
  type Interest,
  type OnboardingHead,
  type OnboardingProps,
  type StepId,
} from "./types";
import "./onboarding.css";

type Tm = ReturnType<typeof onbMessages.useT>;

const STEP_WIDTH: Partial<Record<StepId, number>> = { welcome: 600, interests: 720, channel: 580, claude: 640 };

const INTEREST_ICON: Record<Interest, IconName> = {
  shorts: "aspect916",
  youtube: "youtube",
  podcasts: "mic",
  telegram: "telegram",
  ads: "film",
  edu: "learn",
};

const isField = (el: EventTarget | null) => el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);

// ───────────────────────── nest (the snake at rest above the title) ─────────────────────────

type NestEye = "open" | "closed" | "scan";

function Nest({ eye, crown, hop, flick, hidden }: { eye: NestEye; crown?: readonly CrownState[]; hop: number; flick: boolean; hidden: boolean }) {
  const ref = useRef<SVGSVGElement | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    if (!el || isReducedMotion()) return;
    // motion-id: onboarding-hop (the nest answers the step change: cause and effect)
    el.animate(
      [{ transform: "translateY(0)" }, { transform: "translateY(-7px)", offset: 0.38 }, { transform: "translateY(1px)", offset: 0.78 }, { transform: "translateY(0)" }],
      { duration: 520, easing: "cubic-bezier(.65,0,.35,1)" },
    );
    void blinkMark(el);
  }, [hop]);
  return (
    <div className="ob-nest" data-eye={eye} data-flick={flick || undefined} data-hidden={hidden || undefined} aria-hidden="true">
      <span className="ob-nest-glow" />
      <Mark ref={ref} size={48} tone="primary" eyeColor="var(--agent)" breathing tongue crown={crown} data-intro-target="mark" />
    </div>
  );
}

// ───────────────────────── progress dots ─────────────────────────

/**
 * Progress: 6 px dots on 24×24 hit targets (§3.6, WCAG 2.5.8). They stay clickable for the pointer but
 * out of the Tab order; keyboard and screen-reader users get «Шаг 2 из 7» as text (and ← / Enter).
 */
function Dots({ index, reached, titles, onPick, label }: { index: number; reached: number; titles: string[]; onPick: (i: number) => void; label: string }) {
  return (
    <nav className="ob-dots" aria-label={label} style={{ "--i": index } as CSSProperties}>
      <span className="g-sr">{label}</span>
      <ol>
        {titles.map((title, i) => (
          <li key={i}>
            <button
              type="button"
              className="ob-dot"
              tabIndex={-1}
              data-state={i < index ? "done" : i === index ? "current" : "todo"}
              aria-current={i === index ? "step" : undefined}
              aria-label={`${i + 1}. ${title}`}
              title={title}
              disabled={i > reached || i === index}
              onClick={() => onPick(i)}
            />
          </li>
        ))}
      </ol>
      <span className="ob-dots-ind" aria-hidden="true" />
    </nav>
  );
}

// ───────────────────────── step bodies ─────────────────────────

function WelcomeBody({ tm }: { tm: Tm }) {
  const items = [
    { icon: "strike", t: "welcome.cut.t", d: "welcome.cut.d" },
    { icon: "ink", t: "welcome.make.t", d: "welcome.make.d" },
    { icon: "gaze", t: "welcome.look.t", d: "welcome.look.d" },
  ] as const satisfies readonly { icon: IconName; t: string; d: string }[];
  return (
    <div className="ob-welcome">
      <ul className="ob-pillars">
        {items.map((it) => (
          <li key={it.t} className="ob-pillar">
            <span className="ob-pillar-ico">
              <Icon name={it.icon} size={20} />
            </span>
            <span className="ob-pillar-t">{tm(it.t)}</span>
            <span className="ob-pillar-d">{tm(it.d)}</span>
          </li>
        ))}
      </ul>
      <p className="ob-note">
        <Icon name="clock" size={14} />
        {tm("welcome.time")}
      </p>
    </div>
  );
}

function LanguageBody({ tm, lang, theme }: { tm: Tm; lang: Lang; theme: ThemePref }) {
  const t = useT();
  const preview = tm("lang.preview", { time: fmt.formatTimeHuman(lang, 72.4), date: fmt.formatDate(lang, Date.UTC(2026, 9, 12), "long") });
  return (
    <div className="ob-stack">
      <div className="ob-field">
        <span className="ob-field-label" id="ob-lang-l">
          {t("settings.language")}
        </span>
        <Segmented
          size="l"
          label={t("settings.language")}
          className="ob-seg"
          value={lang}
          options={LANGS.map((l) => ({ value: l, label: <span lang={l === "uz" ? "uz-Latn" : l}>{LANG_LABEL[l]}</span> }))}
          onChange={(v) => setLang(v)}
        />
        <span className="ob-field-hint">{preview}</span>
      </div>
      <div className="ob-field">
        <span className="ob-field-label">{t("settings.theme")}</span>
        <Segmented
          size="l"
          label={t("settings.theme")}
          className="ob-seg"
          value={theme}
          options={[
            { value: "dark", label: t("theme.dark"), icon: "moon" },
            { value: "light", label: t("theme.light"), icon: "sun" },
            { value: "system", label: t("theme.system"), icon: "monitor" },
          ]}
          onChange={(v, at) => withThemeReveal(() => setUiPrefs({ theme: v }), at)}
        />
      </div>
    </div>
  );
}

function InterestsBody({ tm, value, onToggle }: { tm: Tm; value: readonly Interest[]; onToggle: (i: Interest) => void }) {
  return (
    <div className="ob-stack">
      <div className="ob-tiles" role="group" aria-label={tm("what.sub")}>
        {INTERESTS.map((id) => {
          const on = value.includes(id);
          return (
            <button key={id} type="button" className="ob-tile" aria-pressed={on} onClick={() => onToggle(id)}>
              <span className="ob-tile-ico">
                <Icon name={INTEREST_ICON[id]} size={20} active={on} />
              </span>
              <span className="ob-tile-t">{tm(`what.${id}`)}</span>
              <span className="ob-tile-d">{tm(`what.${id}.d`)}</span>
              <span className="ob-tile-check" aria-hidden="true">
                <Icon name="check" size={12} strokeWidth={2.4} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="ob-note" aria-live="polite">
        {value.length ? tm("what.count", { n: value.length }) : tm("what.none")}
      </p>
    </div>
  );
}

function ChannelBody({
  tm,
  text,
  setText,
  parsed,
  showError,
  minutes,
  onSubmit,
}: {
  tm: Tm;
  text: string;
  setText: (s: string) => void;
  parsed: ChannelRef | "invalid" | "video" | null;
  showError: boolean;
  minutes: number;
  onSubmit: () => void;
}) {
  const t = useT();
  const ok = parsed && parsed !== "invalid" && parsed !== "video" ? parsed : null;
  return (
    <div className="ob-stack">
      <div className="ob-field">
        <label className="g-sr" htmlFor="ob-channel">
          {tm("channel.label")}
        </label>
        <TextField
          id="ob-channel"
          size="hero"
          agent
          icon="link"
          value={text}
          placeholder={tm("channel.ph")}
          spellCheck={false}
          autoComplete="off"
          invalid={showError}
          aria-describedby={showError ? "ob-channel-err" : undefined}
          onChange={(e) => setText(e.target.value)}
          onClear={() => setText("")}
          clearLabel={t("common.clear")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
        {showError && (
          <span className="ob-error" id="ob-channel-err" role="alert">
            <Icon name="error" size={14} />
            {tm(parsed === "video" ? "channel.video" : "channel.invalid")}
          </span>
        )}
      </div>
      <div className="ob-research" data-on={ok ? "" : undefined} aria-live="polite">
        {ok ? (
          <>
            <span className="ob-research-ico" data-kind={ok.kind}>
              <Icon name={ok.kind === "youtube" ? "youtube" : "telegram"} size={20} />
            </span>
            <span className="ob-research-main">
              <span className="ob-research-t">{tm(ok.kind === "youtube" ? "channel.yt" : "channel.tg", { handle: ok.handle })}</span>
              <span className="ob-research-d">{tm(ok.kind === "youtube" ? "channel.ytPlan" : "channel.tgPlan")}</span>
            </span>
            {ok.kind === "telegram" && (
              <Pill tone="agent" className="ob-research-cost">
                {tm("channel.cost", { m: minutes })}
              </Pill>
            )}
          </>
        ) : (
          <span className="ob-research-empty">
            <Icon name="dossier" size={16} />
            {t("onb.channel.sub")}
          </span>
        )}
      </div>
    </div>
  );
}

function CopyRow({ text, copy }: { text: string; copy: (s: string) => void | Promise<unknown> }) {
  const t = useT();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDone(false), 1600);
    return () => window.clearTimeout(id);
  }, [done]);
  return (
    <span className="ob-cmd">
      <code>{text}</code>
      <button
        type="button"
        className="g-iconbtn"
        data-size="s"
        aria-label={done ? t("common.copied") : t("common.copy")}
        title={done ? t("common.copied") : t("common.copy")}
        onClick={async () => {
          await copy(text);
          setDone(true);
        }}
      >
        <Icon name={done ? "check" : "copy"} size={14} />
      </button>
    </span>
  );
}

/** The manual route: Anthropic's native one-liner, sign in, check again. */
function ClaudeGuide({ tm, commands, copy, title }: { tm: Tm; commands: { install: string; login: string }; copy: (s: string) => void | Promise<unknown>; title?: boolean }) {
  return (
    <>
      {title && <p className="ob-guide-title">{tm("claude.guide.title")}</p>}
      <ol>
        <li>
          <span>{tm("claude.guide.1")}</span>
          <CopyRow text={commands.install} copy={copy} />
        </li>
        <li>
          <span>{tm("claude.guide.2")}</span>
          <CopyRow text={commands.login} copy={copy} />
        </li>
        <li>
          <span>{tm("claude.guide.3")}</span>
        </li>
      </ol>
    </>
  );
}

/** One-click Claude Code: its stage and strand while it installs, the reason when it failed, the manual fallback. */
function ClaudeInstallBlock({ tm, install, commands, copy, onRecheck }: { tm: Tm; install: ClaudeInstall; commands: { install: string; login: string }; copy: (s: string) => void | Promise<unknown>; onRecheck?: () => void }) {
  const t = useT();
  const ts = setupMessages.useT();
  const lang = useLang();
  const c = install.info;
  const installing = c?.state === "installing";
  const failed = c?.state === "error" && c.errorCode !== "cancelled";
  const p = c && installing ? progressOf(c) : undefined;
  const stage = c && installing ? stageText(ts, lang, c) : "";
  return (
    <div className="ob-install" data-state={c?.state ?? "missing"}>
      {installing ? (
        <div className="ob-install-run">
          <div className="ob-install-line">
            <span className="ob-install-stage" aria-hidden="true">
              <span key={c?.stage ?? "start"}>{stage}</span>
            </span>
            {p !== undefined && <span className="ob-install-pct">{fmt.formatPercent(lang, Math.floor(p * 100))}</span>}
            <Button size="s" variant="ghost" onClick={install.cancel}>
              {ts("cancel")}
            </Button>
          </div>
          <div
            className="gs-track"
            role="progressbar"
            aria-label={tm("claude.installing")}
            aria-valuemin={p === undefined ? undefined : 0}
            aria-valuemax={p === undefined ? undefined : 100}
            aria-valuenow={p === undefined ? undefined : Math.round(p * 100)}
            aria-valuetext={stage}
            data-indeterminate={p === undefined ? "" : undefined}
          >
            <i style={{ transform: `scaleX(${p ?? 0})` }} />
          </div>
        </div>
      ) : failed && c ? (
        <p className="ob-install-err" role="alert">
          <Icon name="error" size={14} />
          <span>{setupErrorText(ts, lang, c)}</span>
        </p>
      ) : (
        <p className="ob-install-note">
          <Icon name="lock" size={14} />
          <span>{tm("claude.install.note", { size: sizeText(lang, c?.sizeHint || 72 * 1024 * 1024) })}</span>
        </p>
      )}
      <details className="ob-manual">
        <summary>
          <Icon name="chevronRight" size={14} />
          {tm("claude.manual")}
        </summary>
        <div className="ob-guide">
          <ClaudeGuide tm={tm} commands={commands} copy={copy} />
          {onRecheck && (
            <Button size="s" variant="secondary" icon="refresh" onClick={onRecheck} className="ob-recheck">
              {t("onb.recheck")}
            </Button>
          )}
        </div>
      </details>
    </div>
  );
}

/**
 * Gargona's cloud brain on the brain step (wave 2): one row. In the ru_by profile the row stays (no path
 * is hidden, owner's rule) with text (б) of note 23 §2.5 — it runs through Anthropic, which does not serve
 * the region — and has no choose button: note 23's table keeps it unavailable there until R2.5.
 */
function CloudBrainRow({ tm, region, chosen, onChoose, first }: { tm: Tm; region?: "std" | "ru_by" | null; chosen: boolean; onChoose: () => void; first: boolean }) {
  const blocked = region === "ru_by";
  return (
    <div className="ob-conn ob-cloud" data-brain-option="cloud" data-first={first || undefined} data-region-note={blocked || undefined} data-unavailable={blocked || undefined}>
      <div className="ob-conn-row" data-state={chosen && !blocked ? "found" : "idle"}>
        <span className="ob-conn-ico">
          <Icon name="globe" size={18} />
        </span>
        <span className="ob-conn-main">
          <span className="ob-conn-t">{tm("cloud.title")}</span>
          <span className="ob-conn-d">{blocked ? tm("cloud.region") : tm("cloud.desc")}</span>
        </span>
        {blocked ? null : chosen ? (
          <Pill tone="ok" className="ob-conn-pill">
            {tm("cloud.chosen")}
          </Pill>
        ) : (
          <Button size="s" variant="secondary" data-brain-choose="cloud" onClick={onChoose}>
            {tm("cloud.choose")}
          </Button>
        )}
      </div>
    </div>
  );
}

function ClaudeBody({
  tm,
  status,
  checking,
  commands,
  desktopPhase,
  desktopNote,
  onConnectDesktop,
  onConfirmDesktop,
  onCancelDesktop,
  onLogin,
  copy,
  strip,
  install,
  onRecheck,
  region,
  cloud,
}: {
  region?: "std" | "ru_by" | null;
  /** Gargona's cloud brain row (absent: the app does not offer it) */
  cloud?: { chosen: boolean; choose: () => void };
  strip?: ReactNode;
  install?: ClaudeInstall;
  onRecheck?: () => void;
  tm: Tm;
  status: ClaudeStatus | null;
  checking: boolean;
  commands: { install: string; login: string };
  desktopPhase: "idle" | "confirm" | "busy" | "done" | "failed";
  desktopNote: string;
  onConnectDesktop?: () => void;
  onConfirmDesktop: () => void;
  onCancelDesktop: () => void;
  onLogin?: () => void;
  copy: (s: string) => void | Promise<unknown>;
}) {
  const t = useT();
  const code = status?.code;
  const desk = status?.desktop;
  const codeState = checking ? "checking" : code?.state ?? "checking";
  const installing = codeState === "missing" && install?.info?.state === "installing";
  // the comet stands where the install is and moves only with it (ВЗ.28)
  const installP = installing && install?.info ? progressOf(install.info) : undefined;
  const head = useSteppedProgress(installP);
  // the brain paths in order (note 23 §2.4, R1.1): with no Claude on this computer the cloud brain comes
  // first (nothing to install); otherwise Claude first. In ru_by Claude stays (no path is hidden) and the
  // cloud brain is last, with text (б).
  const noClaude = codeState === "missing" && desk?.state === "missing";
  const cloudFirst = !!cloud && region !== "ru_by" && noClaude;
  const cloudRow = cloud ? <CloudBrainRow tm={tm} region={region} chosen={cloud.chosen} onChoose={cloud.choose} first={cloudFirst} /> : null;
  const order = [...(cloudFirst ? ["cloud"] : []), "code", "desktop", ...(cloud && !cloudFirst ? ["cloud"] : [])].join(",");
  return (
    <div className="ob-stack" data-brain-order={order} data-region={region || undefined}>
      {cloudFirst && cloudRow}
      <div className="ob-conn" data-installing={installing || undefined}>
        {installing && <Comet progress={installP === undefined ? 0 : head} />}
        <div className="ob-conn-row" data-state={installing ? "installing" : codeState}>
          <span className="ob-conn-ico" data-tone="agent">
            <Icon name="coil" size={18} />
          </span>
          <span className="ob-conn-main">
            <span className="ob-conn-t">{tm("claude.code")}</span>
            <span className="ob-conn-d">
              {codeState === "checking"
                ? tm("claude.checking")
                : installing && install?.info
                  ? tm("claude.installing")
                  : codeState === "found"
                  ? code?.version
                    ? tm("claude.found", { version: `v${code.version}` })
                    : tm("claude.ready")
                  : codeState === "signin"
                    ? tm("claude.signin")
                    : tm("claude.notfound")}
            </span>
          </span>
          {codeState === "found" && (
            <Pill tone="ok" className="ob-conn-pill">
              {tm("claude.ready")}
            </Pill>
          )}
          {codeState === "checking" && <span className="ob-conn-slit" aria-hidden="true" />}
          <WaitElapsed active={codeState === "checking"} corner />
        </div>
        {codeState === "missing" &&
          (install ? (
            <ClaudeInstallBlock tm={tm} install={install} commands={commands} copy={copy} onRecheck={onRecheck} />
          ) : (
            <div className="ob-guide">
              <ClaudeGuide tm={tm} commands={commands} copy={copy} title />
            </div>
          ))}
        <div className="ob-conn-sep" />
        <div className="ob-conn-row" data-state={desk?.state ?? "checking"}>
          <span className="ob-conn-ico">
            <Icon name="monitor" size={18} />
          </span>
          <span className="ob-conn-main">
            <span className="ob-conn-t">{tm("claude.desktop")}</span>
            <span className="ob-conn-d">
              {!desk ? "…" : desk.state === "connected" ? tm("desktop.connected") : desk.state === "available" ? tm("desktop.available") : tm("desktop.missing")}
            </span>
          </span>
          {desk?.state === "connected" && (
            <Pill tone="ok" className="ob-conn-pill">
              {tm("claude.ready")}
            </Pill>
          )}
          {desk?.state === "available" && onConnectDesktop && desktopPhase === "idle" && (
            <Button size="s" variant="secondary" onClick={onConnectDesktop}>
              {tm("desktop.connect")}
            </Button>
          )}
        </div>
        {(desktopPhase === "confirm" || desktopPhase === "busy") && (
          <div className="ob-confirm" role="group" aria-label={tm("claude.desktop")}>
            <p>{tm("desktop.confirm")}</p>
            <div className="ob-confirm-actions">
              <Button size="s" variant="ghost" onClick={onCancelDesktop} disabled={desktopPhase === "busy"}>
                {t("common.cancel")}
              </Button>
              <Button size="s" variant="primary" onClick={onConfirmDesktop} loading={desktopPhase === "busy"}>
                {tm("desktop.confirm.ok")}
              </Button>
            </div>
          </div>
        )}
        {(desktopPhase === "done" || desktopPhase === "failed") && (
          <p className="ob-conn-note" data-tone={desktopPhase === "done" ? "ok" : "danger"} role="status">
            <Icon name={desktopPhase === "done" ? "checkCircle" : "error"} size={14} />
            {desktopNote}
          </p>
        )}
      </div>
      {/* the heads need Claude: while it is missing the install guide gets the room */}
      {codeState !== "missing" && strip}
      {!cloudFirst && cloudRow}
      <div className="ob-notes">
        <p className="ob-note">
          <Icon name="lock" size={14} />
          {tm("claude.never")}
        </p>
        {codeState === "missing" && <p className="ob-note">{tm("claude.editorOnly")}</p>}
      </div>
    </div>
  );
}

interface HeadView {
  head: OnboardingHead;
  name: string;
  desc: string;
  eye: EyeState;
  /** full status for screen readers */
  state: string;
  /** visible status chip (working: «40 %», sign-in needed) */
  chip: string | null;
  group: "builtin" | "connected" | "suggested";
}

function useHeadViews(heads: readonly OnboardingHead[] | null, tm: Tm): HeadView[] {
  const t = useT();
  const lang = useLang();
  return useMemo(() => {
    if (!heads) return [];
    return heads.map((h) => {
      const builtin = h.source === "built-in";
      const own = builtin && (h.kind === "edit" || h.kind === "motion" || h.kind === "ears" || h.kind === "eyes") ? h.kind : null;
      const name = own ? tm(`head.${own}`) : h.label;
      const kindDesc = h.kind === "edit" || h.kind === "motion" || h.kind === "ears" || h.kind === "eyes" ? h.blurb ?? "" : tm(`kind.${h.kind}`);
      const desc = own ? tm(`head.${own}.d`) : kindDesc;
      let eye: EyeState;
      let state: string;
      let chip: string | null = null;
      if (h.working) {
        eye = "working";
        chip = fmt.formatPercent(lang, Math.round(h.working.progress * 100));
        state = `${tm("heads.working")} · ${chip}`;
      } else if (h.status === "ready" || h.status === "connected" || h.status === "configured") {
        eye = "open";
        state = t("heads.state.connected");
      } else if (h.status === "needs-auth" || h.status === "failed") {
        eye = "half";
        state = t("heads.state.signin");
        chip = state;
      } else {
        eye = "closed";
        state = t("heads.state.off");
      }
      const group: HeadView["group"] = builtin ? "builtin" : h.status === "missing" ? "suggested" : "connected";
      return { head: h, name, desc, eye, state, chip, group };
    });
  }, [heads, tm, t, lang]);
}

/** «Много голов», compact: what Claude can call, as one strip under the connection card. */
function HeadsStrip({ tm, views, onHow }: { tm: Tm; views: HeadView[]; onHow?: (id: string) => void }) {
  const t = useT();
  const shown = views.filter((v) => v.group !== "suggested");
  const suggested = views.filter((v) => v.group === "suggested");
  const working = views.filter((v) => v.head.working).length;
  return (
    <section className="ob-strip" aria-label={tm("heads.strip")}>
      <div className="ob-strip-head">
        <span className="ob-strip-title">{tm("heads.strip")}</span>
        {views.length > 0 && (
          <span className="ob-strip-sum">
            <SlitEye state={working ? "working" : "open"} size={12} />
            {/* "working" means busy right now; "0 working" read as "none of them work", so it shows only when some are busy */}
            {working ? tm("heads.summary", { connected: t("count.headsConnected", { n: shown.length }), working: t("count.headsWorking", { n: working }) }) : t("count.headsConnected", { n: shown.length })}
          </span>
        )}
      </div>
      {views.length === 0 ? (
        <div className="ob-strip-list" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="ob-chiphead g-skel" style={{ width: 92 + (i % 3) * 18 }} />
          ))}
        </div>
      ) : (
        <ul className="ob-strip-list">
          {shown.map((v) => (
            <li key={v.head.id} className="ob-chiphead" data-eye={v.eye} title={v.desc ? `${v.name} — ${v.desc}` : v.name}>
              <Icon name={HEAD_ICON[v.head.id] ?? HEAD_ICON[v.head.kind] ?? "heads"} size={14} />
              <span className="ob-chiphead-name">{v.name}</span>
              {v.chip ? <span className="ob-chiphead-state">{v.chip}</span> : null}
              <SlitEye state={v.eye} size={12} className="ob-chiphead-eye" label={v.state} />
            </li>
          ))}
          {suggested.length > 0 && (
            <li className="ob-chiphead" data-more="">
              {onHow ? (
                <button type="button" className="ob-chiphead-more" onClick={() => onHow(suggested[0].head.id)}>
                  {tm("heads.more", { n: suggested.length })}
                  <Icon name="arrowRight" size={12} />
                </button>
              ) : (
                <span className="ob-chiphead-name">{tm("heads.more", { n: suggested.length })}</span>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** Step «Выделите — и спросите»: the coach card's three beats and, at the end, the result. */
function AskBody({ tm, phase, lang }: { tm: Tm; phase: SamplePhase; lang: Lang }) {
  const steps = [
    { key: "ask.step.select", state: phase === "idle" ? "current" : "done" },
    { key: "ask.step.ask", state: phase === "idle" ? "todo" : phase === "selected" ? "current" : "done" },
    { key: "ask.step.watch", state: phase === "running" ? "current" : phase === "done" ? "done" : "todo" },
  ] as const;
  const from = fmt.formatTimeHuman(lang, SAMPLE_SECONDS, false);
  const to = fmt.formatTimeHuman(lang, SAMPLE_RESULT_SECONDS, false);
  return (
    <div className="ob-ask">
      <ol className="ob-ask-steps">
        {steps.map((st, i) => (
          <li key={st.key} data-state={st.state}>
            <span className="ob-ask-n" aria-hidden="true">
              {st.state === "done" ? <Icon name="check" size={12} strokeWidth={2.4} /> : i + 1}
            </span>
            <span className="ob-ask-t">
              {tm(st.key)}
              {st.key === "ask.step.ask" && (
                <span className="ob-ask-k">
                  <Shortcut combo="Ctrl+Enter" />
                </span>
              )}
            </span>
            {st.state === "current" && phase === "running" && <span className="ob-ask-slit" aria-hidden="true" />}
          </li>
        ))}
      </ol>
      <div className="ob-ask-result" data-on={phase === "done" || undefined} aria-live="polite">
        {phase === "done" && (
          <>
            <span className="ob-ask-result-main">
              <Icon name="checkCircle" size={18} />
              <span className="g-tc-l">{tm("ask.result", { from, to })}</span>
            </span>
            <span className="ob-ask-result-note">{tm("ask.result.note")}</span>
            <span className="g-sr">{tm("ask.done.announce", { from, to })}</span>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── the shell ─────────────────────────

export function Onboarding(props: OnboardingProps) {
  const t = useT();
  const tm = onbMessages.useT();
  const lang = useLang();
  const prefs = useUiPrefs();
  const commands = props.commands ?? DEFAULT_COMMANDS;
  const minutes = props.studyMinutes ?? 4;
  const copy = props.copyText ?? ((s: string) => navigator.clipboard?.writeText(s));

  const startIndex = Math.max(0, STEPS.indexOf(props.initialStep ?? "welcome"));
  const [index, setIndex] = useState(startIndex);
  const [reached, setReached] = useState(startIndex);
  const [hop, setHop] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [seen, setSeen] = useState<StepId[]>([STEPS[startIndex]]);
  const [interests, setInterests] = useState<Interest[]>(() => [...(props.initialInterests ?? [])]);
  const [channelText, setChannelText] = useState(props.initialChannel ?? "");
  const [channelError, setChannelError] = useState(false);
  const [studying, setStudying] = useState<ChannelRef | null>(null);
  const [claude, setClaude] = useState<ClaudeStatus | null>(null);
  const [cloudChosen, setCloudChosen] = useState(props.brainChoice === "cloud");
  const [checking, setChecking] = useState(false);
  const [desktopPhase, setDesktopPhase] = useState<"idle" | "confirm" | "busy" | "done" | "failed">("idle");
  const [desktopNote, setDesktopNote] = useState("");
  const [heads, setHeads] = useState<readonly OnboardingHead[] | null>(Array.isArray(props.heads) ? (props.heads as readonly OnboardingHead[]) : null);
  const [name, setName] = useState(props.member.name);
  const [skipped, setSkipped] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [sample, setSample] = useState<SamplePhase>("idle");
  const studio = useRef<SampleStudioHandle | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const cardFaceRef = useRef<HTMLDivElement | null>(null);
  const busy = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const step = STEPS[index];
  const parsed = useMemo(() => parseChannel(channelText), [channelText]);
  const headViews = useHeadViews(heads, tm);

  const titles = useMemo<string[]>(
    () => [tm("welcome.title"), t("onb.lang"), t("onb.what"), t("onb.channel"), t("onb.claude"), t("onb.ask"), t("onb.done")],
    [t, tm],
  );

  // data: heads (prefetch) and the Claude check
  useEffect(() => {
    const h = latest.current.heads;
    if (typeof h === "function") {
      let live = true;
      h().then((list) => live && setHeads(list)).catch(() => live && setHeads([]));
      return () => {
        live = false;
      };
    }
    if (h) setHeads(h);
  }, []);

  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const s = await latest.current.checkClaude();
      setClaude(s);
    } catch {
      setClaude({ code: { state: "missing" }, desktop: { state: "missing" } });
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void runCheck();
  }, [runCheck]);
  useEffect(() => {
    if (step === "claude" && claude && claude.code.state !== "found") void runCheck();
    // re-check on entering the step only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    if (step !== "ask") setSample("idle");
  }, [step]);

  // back from the terminal or the browser where Claude was installed or signed in: look again (≤ 1 per 3 s)
  const needsClaude = step === "claude" && !!claude && claude.code.state !== "found";
  useEffect(() => {
    if (!needsClaude) return;
    let last = 0;
    const again = () => {
      if (document.visibilityState === "hidden" || Date.now() - last < 3000) return;
      last = Date.now();
      void runCheck();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [needsClaude, runCheck]);

  // the one-click Claude Code install finished: look again (it is usually «войдите» next)
  const installState = props.claudeInstall?.info?.state;
  const prevInstall = useRef(installState);
  useEffect(() => {
    const was = prevInstall.current;
    prevInstall.current = installState;
    if (was === "installing" && installState !== "installing") void runCheck();
  }, [installState, runCheck]);

  // enter animation of the step content (motion-id: onboarding-step — a change of state)
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    if (!isReducedMotion()) {
      const ease = "cubic-bezier(.16,1,.3,1)";
      const from = `translateX(${12 * dir}px)`;
      el.animate([{ transform: from }, { transform: "none" }], { duration: 560, easing: ease });
      // text and body cross-fade in; the member card brings its own flip, the buttons stay solid
      for (const part of el.querySelectorAll<HTMLElement>(":scope > :not(.ob-actions):not(.ob-done-body)")) {
        part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: ease });
      }
      const title = el.querySelector<HTMLElement>(".ob-title-in");
      title?.animate([{ transform: "translateY(105%)" }, { transform: "none" }], { duration: 640, easing: ease });
    }
    headingRef.current?.focus({ preventScroll: true });
    setAnnounce(tm("announce", { i: index + 1, n: STEPS.length, title: titles[index] }));
    // only when the step changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const go = useCallback(
    async (next: number) => {
      if (busy.current || next === index || next < 0 || next >= STEPS.length) return;
      busy.current = true;
      const d: 1 | -1 = next > index ? 1 : -1;
      const el = contentRef.current;
      if (el && !isReducedMotion()) {
        // motion-id: onboarding-step
        await el
          .animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-12 * d}px)` }], { duration: 160, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" })
          .finished.catch(() => undefined);
      }
      setDir(d);
      setIndex(next);
      setReached((r) => Math.max(r, next));
      setSeen((s) => (s.includes(STEPS[next]) ? s : [...s, STEPS[next]]));
      setHop((h) => h + 1);
      busy.current = false;
    },
    [index],
  );

  const finish = useCallback(
    (wasSkipped: boolean) => {
      latest.current.onFinish({
        lang,
        theme: prefs.theme,
        interests,
        channel: studying,
        claude,
        skipped: wasSkipped || skipped,
        memberName: name,
        seen,
      });
    },
    [lang, prefs.theme, interests, studying, claude, skipped, name, seen],
  );

  const startStudy = useCallback(() => {
    if (!parsed || parsed === "invalid" || parsed === "video") return;
    // A YouTube channel is only remembered (nothing is read from youtube.com): no «Claude is studying».
    if (parsed.kind === "telegram") setStudying(parsed);
    void latest.current.onStudyChannel?.(parsed);
  }, [parsed]);

  /** The step's primary action (Enter). */
  const primary = useCallback(() => {
    switch (step) {
      case "channel":
        if (parsed === "invalid" || parsed === "video") {
          setChannelError(true);
          return;
        }
        if (parsed && (!studying || studying.url !== parsed.url)) startStudy();
        void go(index + 1);
        return;
      case "claude": {
        if (checking) return;
        const inst = latest.current.claudeInstall;
        if (claude?.code.state === "found") void go(index + 1);
        else if (claude?.code.state === "signin" && latest.current.loginClaude) {
          void (async () => {
            await latest.current.loginClaude?.();
            void runCheck();
          })();
        } else if (claude?.code.state === "missing" && inst) {
          if (inst.info?.state !== "installing") inst.start();
        } else void runCheck();
        return;
      }
      case "ask":
        if (sample === "done") void go(index + 1);
        else if (sample !== "running") studio.current?.ask();
        return;
      case "done":
        finish(false);
        return;
      default:
        void go(index + 1);
    }
  }, [step, parsed, studying, startStudy, go, index, checking, claude, runCheck, finish, sample]);

  const skip = useCallback(() => {
    setSkipped(true);
    void go(STEPS.length - 1);
  }, [go]);

  // keyboard: Enter = primary, ← = back (Alt+← inside fields and radio groups)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (step === "ask" && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.defaultPrevented) {
        e.preventDefault();
        if (sample !== "running" && sample !== "done") studio.current?.ask();
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
        const tgt = e.target instanceof HTMLElement ? e.target : null;
        // buttons, radios, tabs, links and fields activate natively (the channel field submits itself)
        if (tgt && (tgt.closest("button, a, [role='radio'], [role='tab'], select, .ob-card") || isField(tgt))) return;
        e.preventDefault();
        primary();
      } else if (e.key === "ArrowLeft") {
        const inField = isField(e.target) || (e.target instanceof HTMLElement && !!e.target.closest("[role='radiogroup'], .ob-card"));
        if (inField && !e.altKey) return;
        if (index > 0 && step !== "done") {
          e.preventDefault();
          void go(index - 1);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [primary, go, index, step, sample]);

  const crown: CrownState[] | undefined = useMemo(() => {
    if (step !== "claude" || !heads) return undefined;
    return heads
      .filter((h) => h.status !== "missing")
      .slice(0, 9)
      .map((h) => (h.working ? "working" : h.status === "needs-auth" || h.status === "failed" ? "signin" : "idle"));
  }, [step, heads]);

  const nestEye: NestEye =
    step === "claude" ? (claude?.code.state === "found" && !checking ? "open" : "closed") : step === "channel" && parsed && parsed !== "invalid" && parsed !== "video" && parsed.kind === "telegram" ? "scan" : "open";

  const title = titles[index];
  const sub: ReactNode =
    step === "welcome"
      ? tm("welcome.sub")
      : step === "language"
        ? tm("lang.sub")
        : step === "interests"
          ? tm("what.sub")
          : step === "channel"
            ? tm("channel.sub")
            : step === "claude"
              ? t("onb.claude.sub")
              : step === "ask"
                ? tm("ask.sub")
                : props.member.plan.kind === "none"
                  ? tm("done.subNoPlan")
                  : tm("done.sub");


  let body: ReactNode = null;
  if (step === "welcome") body = <WelcomeBody tm={tm} />;
  else if (step === "language") body = <LanguageBody tm={tm} lang={lang} theme={prefs.theme} />;
  else if (step === "interests")
    body = <InterestsBody tm={tm} value={interests} onToggle={(i) => setInterests((v) => (v.includes(i) ? v.filter((x) => x !== i) : [...v, i]))} />;
  else if (step === "channel")
    body = (
      <ChannelBody
        tm={tm}
        text={channelText}
        setText={(s) => {
          setChannelText(s);
          setChannelError(false);
        }}
        parsed={parsed}
        showError={channelError && (parsed === "invalid" || parsed === "video")}
        minutes={minutes}
        onSubmit={primary}
      />
    );
  else if (step === "claude")
    body = (
      <ClaudeBody
        tm={tm}
        region={props.region}
        cloud={
          props.onChooseCloudBrain
            ? {
                chosen: cloudChosen,
                choose: () => {
                  setCloudChosen(true);
                  void Promise.resolve(latest.current.onChooseCloudBrain?.()).catch(() => setCloudChosen(false));
                },
              }
            : undefined
        }
        status={claude}
        checking={checking}
        commands={commands}
        desktopPhase={desktopPhase}
        desktopNote={desktopNote}
        onConnectDesktop={props.connectDesktop ? () => setDesktopPhase("confirm") : undefined}
        onCancelDesktop={() => setDesktopPhase("idle")}
        onConfirmDesktop={async () => {
          const fn = latest.current.connectDesktop;
          if (!fn) return;
          setDesktopPhase("busy");
          try {
            const r = await fn();
            if (r.ok) {
              setDesktopPhase("done");
              setDesktopNote(tm("desktop.done"));
              setClaude((c) => (c ? { ...c, desktop: { state: "connected" } } : c));
            } else {
              setDesktopPhase("failed");
              setDesktopNote(tm("desktop.failed", { reason: r.message ?? "—" }));
            }
          } catch (e) {
            setDesktopPhase("failed");
            setDesktopNote(tm("desktop.failed", { reason: e instanceof Error ? e.message : String(e) }));
          }
        }}
        onLogin={
          props.loginClaude
            ? async () => {
                await latest.current.loginClaude?.();
                void runCheck();
              }
            : undefined
        }
        copy={copy}
        install={props.claudeInstall}
        onRecheck={() => void runCheck()}
        strip={<HeadsStrip tm={tm} views={headViews} onHow={props.onHowToConnect} />}
      />
    );
  else if (step === "ask") body = <AskBody tm={tm} phase={sample} lang={lang} />;
  else if (step === "done") {
    const plan = props.member.plan;
    const none = plan.kind === "none";
    const planLabel = none ? tm("card.none") : plan.kind === "trial" ? tm("card.trialName") : "Pro";
    const planDetail = none
      ? tm("card.noneDetail")
      : plan.kind === "pro" && plan.until
        ? tm("card.until", { date: fmt.formatDate(lang, plan.until, "long") })
        : t("plan.left", { n: plan.daysLeft });
    body = (
      <div className="ob-done">
        <MemberCard
          name={name}
          memberNo={props.member.no}
          memberSince={props.member.since}
          planLabel={planLabel}
          planDetail={planDetail}
          share={none ? 0 : plan.share}
          tone={none ? "muted" : "primary"}
          flipIn
          faceRef={cardFaceRef}
          onNameChange={(n) => {
            setName(n);
            latest.current.onRename?.(n);
          }}
        />
      </div>
    );
  }

  // actions
  const back = index > 0 && step !== "done" ? (
    <Button variant="ghost" size="xl" icon="arrowLeft" onClick={() => void go(index - 1)} className="ob-back">
      {t("nav.back")}
    </Button>
  ) : null;
  let actions: ReactNode;
  if (step === "welcome") {
    actions = (
      <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
        {tm("welcome.go")}
      </Button>
    );
  } else if (step === "channel") {
    const ready = parsed && parsed !== "invalid" && parsed !== "video" ? parsed : null;
    actions = (
      <>
        {back}
        {channelText.trim() && (
          <Button variant="secondary" size="xl" onClick={() => void go(index + 1)}>
            {tm("channel.skip")}
          </Button>
        )}
        <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
          {ready ? tm(ready.kind === "telegram" ? "channel.study" : "channel.remember") : t("nav.next")}
        </Button>
      </>
    );
  } else if (step === "claude") {
    const found = claude?.code.state === "found";
    const inst = props.claudeInstall;
    // Claude Code is missing and the app can install it: one click instead of a terminal
    const canInstall = !checking && claude?.code.state === "missing" && !!inst;
    const installing = canInstall && inst?.info?.state === "installing";
    const instP = installing && inst?.info ? progressOf(inst.info) : undefined;
    // installed but signed out: «Войти в Claude» is the step's main action, «Проверить снова» the quiet one
    const signin = !checking && claude?.code.state === "signin" && !!props.loginClaude;
    actions = (
      <>
        {back}
        {!found && (
          <Button variant="secondary" size="xl" onClick={() => void go(index + 1)} disabled={checking}>
            {t("onb.later")}
          </Button>
        )}
        {signin ? (
          <>
            <Button variant="secondary" size="xl" icon="refresh" onClick={() => void runCheck()}>
              {t("onb.recheck")}
            </Button>
            <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
              {tm("claude.loginPrimary")}
            </Button>
          </>
        ) : canInstall && installing ? (
          // the button fills up while Claude Code installs («Устанавливаю · 42 %»)
          <Button size="xl" className="gs-primary" data-progress="" aria-disabled aria-busy style={{ "--gs-p": instP ?? 0 } as CSSProperties}>
            {instP === undefined ? setupMessages.t("installing") : setupMessages.t("installingP", { p: fmt.formatPercent(lang, Math.floor(instP * 100)) })}
          </Button>
        ) : canInstall ? (
          <Button variant="primary" size="xl" kbd="Enter" icon="download" onClick={primary}>
            {tm("claude.install")}
          </Button>
        ) : (
          <Button variant="primary" size="xl" kbd="Enter" onClick={primary} loading={checking} disabled={checking}>
            {found ? t("nav.next") : t("onb.recheck")}
          </Button>
        )}
      </>
    );
  } else if (step === "ask") {
    actions = (
      <>
        {back}
        {sample === "done" ? (
          <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
            {t("nav.next")}
          </Button>
        ) : (
          <Button variant="primary" size="xl" kbd={sample === "running" ? undefined : "Ctrl+Enter"} onClick={primary} loading={sample === "running"} aria-disabled={sample === "running" || undefined}>
            {sample === "running" ? tm("ask.running") : tm("ask.go")}
          </Button>
        )}
      </>
    );
  } else if (step === "done") {
    actions = (
      <>
        {props.onShareCard && (
          <Button
            variant="secondary"
            size="xl"
            icon="telegram"
            onClick={() => {
              const face = cardFaceRef.current;
              if (face) void latest.current.onShareCard?.({ ...props.member, name }, face);
            }}
          >
            {t("share.tg")}
          </Button>
        )}
        <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
          {t("nav.start")}
        </Button>
      </>
    );
  } else {
    actions = (
      <>
        {back}
        <Button variant="primary" size="xl" kbd="Enter" onClick={primary}>
          {t("nav.next")}
        </Button>
      </>
    );
  }

  return (
    <div className="ob" role="main" aria-label={tm("region")} data-step={step}>
      <div className="ob-ambient" aria-hidden="true" />
      <header className="ob-bar">
        <div className="ob-bar-start">
          {studying && (
            <Pill tone="agent" className="ob-study" title={studying.url}>
              <SlitEye state="working" size={14} />
              {tm("channel.started")}
            </Pill>
          )}
        </div>
        <Dots index={index} reached={reached} titles={titles} label={tm("progress", { i: index + 1, n: STEPS.length })} onPick={(i) => void go(i)} />
        <div className="ob-bar-end">
          {step !== "claude" && step !== "done" && (
            <Button variant="ghost" size="s" onClick={skip} className="ob-skip">
              {t("nav.skip")}
            </Button>
          )}
        </div>
      </header>

      <div className="ob-scroll">
        <div className="ob-col" data-dock={step === "ask" || undefined} style={{ "--ob-w": `${STEP_WIDTH[step] ?? 560}px` } as CSSProperties}>
          <Nest eye={nestEye} crown={crown} hop={hop} flick={step === "welcome"} hidden={step === "done" || step === "ask"} />
          <div ref={contentRef} className="ob-content" key={step}>
            <h1 ref={headingRef} className="ob-title" tabIndex={-1}>
              <span className="ob-title-in">{title}</span>
            </h1>
            <p className="ob-sub">{sub}</p>
            <div className={step === "done" ? "ob-body ob-done-body" : "ob-body"}>{body}</div>
            <div className="ob-actions">{actions}</div>
            {step === "done" && props.onShareCard && <p className="ob-share-note">{tm("done.share.note")}</p>}
          </div>
        </div>
        {step === "ask" && (
          <div className="ob-stagewrap">
            <SampleStudio handle={studio} onPhase={setSample} />
          </div>
        )}
      </div>

      <footer className="ob-foot" aria-hidden="true">
        <span>
          <Shortcut combo="Enter" /> {step === "done" ? t("nav.start").toLowerCase() : tm("keys.next")}
        </span>
        {index > 0 && step !== "done" && (
          <span>
            <Shortcut combo="Left" /> {tm("keys.back")}
          </span>
        )}
        {step === "interests" && (
          <span>
            <Shortcut combo="Space" /> {tm("keys.toggle")}
          </span>
        )}
        {step === "ask" && sample !== "done" && (
          <span>
            <Shortcut combo="Ctrl+Enter" /> {tm("keys.ask")}
          </span>
        )}
      </footer>
      <div className="g-sr" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

export { parseChannel } from "./channel";
