// «Подготовка студии»: the first screen of a packaged Gargona when FFmpeg is missing (after the boot
// intro, before onboarding), and the same screen later from Settings › Компоненты or the Home notice.
// It continues the installer: the G-coil on the void, a crown of ticks that light up as tools arrive,
// cards that stagger in, a lilac comet on the card that works, a check that flips in when it is done.
// One primary action: «Установить всё нужное» (FFmpeg → speech, one at a time); the Uzbek
// model and Claude Code are opt-in on their own cards. The creator may continue while the optional
// ones (or everything, «Продолжить в фоне») download; Home and the toolbar show a small progress.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { fmt, useLang } from "../i18n";
import { Icon } from "../icons";
import { isReducedMotion } from "../theme";
import { Button, IconButton } from "../ui";
import { CATALOG, isUsable } from "./catalog";
import { ComponentCard } from "./ComponentCard";
import { Emblem, type EmblemState, type TickState } from "./Emblem";
import { sm } from "./messages";
import { cancelComponent, installComponent, installMany, installRecommended, useComponents } from "./store";
import { componentName, errorText, progressOf, remainingBytes, sizeText } from "./text";
import type { ComponentId, ComponentInfo } from "./types";
import "./setup.css";

export interface SetupProps {
  /** "boot": a screen of its own on first run; "overlay": over Home or the workspace, with a close button */
  mode?: "boot" | "overlay";
  /** continue to the next screen (boot) or close (overlay); downloads keep going in the background */
  onDone: () => void;
  /** start these installs at once (e.g. «Нужен FFmpeg» → Установить) */
  autoInstall?: readonly ComponentId[];
  /** mounted under the intro floor: hold the entrance until this turns false */
  holdEntrance?: boolean;
  /** where components live, for the honest note; default from the components' own paths */
  folder?: string;
}

/** The components folder from an installed component's path (…\.gargona\components\ffmpeg\bin\ffmpeg.exe). */
export function componentsFolder(items: readonly ComponentInfo[]): string | null {
  for (const c of items) {
    if (c.source !== "components" || !c.path) continue;
    const m = /^(.*?[\\/]components)(?:[\\/]|$)/i.exec(c.path);
    if (m) return m[1];
  }
  return null;
}

const FALLBACK_FOLDER = "~\\.gargona\\components";
function tickOf(c: ComponentInfo, optional: boolean): TickState {
  if (isUsable(c)) return "done";
  if (c.state === "installing") return "working";
  if (c.state === "error" && c.errorCode !== "cancelled") return "error";
  return optional ? "optional" : "pending";
}

export function Setup({ mode = "boot", onDone, autoInstall, holdEntrance = false, folder }: SetupProps) {
  const tm = sm.useT();
  const lang = useLang();
  const snap = useComponents();
  const root = useRef<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [live, setLive] = useState("");

  const needMeta = CATALOG.filter((m) => m.group === "need");
  const optMeta = CATALOG.filter((m) => m.group === "optional");
  const needItems = needMeta.map((m) => snap.byId[m.id]);
  const needDone = needItems.filter(isUsable).length;
  const allNeedDone = needDone === needItems.length;
  const busy = snap.active.length > 0 || snap.queued.length > 0;
  const ffmpegOk = isUsable(snap.byId.ffmpeg);
  const left = remainingBytes(needItems);
  const startable = needItems.some((c) => !isUsable(c) && c.state !== "installing" && !snap.queued.includes(c.id));

  const emblem: EmblemState = busy ? "working" : allNeedDone ? "done" : "idle";
  const ticks = CATALOG.map((m) => tickOf(snap.byId[m.id], m.group === "optional"));
  const where = folder || componentsFolder(snap.items) || FALLBACK_FOLDER;

  // overall progress of the needed tools: finished ones count whole, the running one by its bar
  let overall = 0;
  for (const c of needItems) {
    if (isUsable(c)) overall += 1;
    // the running stage's own bar (a stage without one counts as half done), never quite whole
    else if (c.state === "installing") overall += Math.min(0.95, (progressOf(c) ?? 0.5) * 0.95);
  }
  overall /= Math.max(1, needItems.length);

  // «Нужен FFmpeg» → straight into the install
  const auto = useRef(autoInstall);
  useEffect(() => {
    const ids = auto.current;
    if (ids?.length) void installMany(ids);
  }, []);

  // announcements for screen readers: start, finish, failure, and «Студия готова»
  const prev = useRef<Record<string, string>>({});
  const prevAll = useRef(allNeedDone);
  useEffect(() => {
    const msgs: string[] = [];
    for (const c of snap.items) {
      const was = prev.current[c.id];
      prev.current[c.id] = c.state;
      if (!was || was === c.state) continue;
      const name = componentName(tm, c.id);
      if (c.state === "installing") msgs.push(tm("live.started", { name }));
      else if (c.state === "ready" || c.state === "external") msgs.push(tm("live.ready", { name }));
      else if (c.state === "error") msgs.push(tm("live.error", { name, reason: errorText(tm, lang, c) }));
    }
    if (allNeedDone && !prevAll.current) msgs.push(tm("live.allDone"));
    prevAll.current = allNeedDone;
    if (msgs.length) setLive(msgs.join(". "));
  }, [snap, allNeedDone, tm, lang]);

  // entrance: focus the title once the screen is revealed
  useLayoutEffect(() => {
    if (holdEntrance) return;
    heading.current?.focus({ preventScroll: true });
  }, [holdEntrance]);

  const leave = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    const el = root.current;
    if (el && !isReducedMotion()) {
      // motion-id: setup-leave (the preparation screen hands over to the studio)
      await el
        .animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(1.012)" }], { duration: 240, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" })
        .finished.catch(() => undefined);
    }
    onDone();
  }, [leaving, onDone]);

  // the title answers the state: «Подготовка студии» → «Студия готова»
  const done = allNeedDone && !busy;
  const title = done ? tm("title.done") : tm("title");
  const sub = done ? tm("sub.done") : mode === "overlay" ? tm("sub.overlay") : tm("sub");

  let primary: { label: string; onClick?: () => void; progress?: number; size?: string };
  let secondary: { label: string; onClick: () => void } | null = null;
  if (allNeedDone) primary = { label: mode === "overlay" ? tm("close") : tm("continue"), onClick: () => void leave() };
  else if (busy && !startable) {
    if (ffmpegOk) primary = { label: tm("continue"), onClick: () => void leave() };
    else {
      // the button itself fills up while the needed tools install
      primary = { label: tm("installingP", { p: fmt.formatPercent(lang, Math.floor(overall * 100)) }), progress: overall };
      secondary = { label: tm("background"), onClick: () => void leave() };
    }
  } else {
    primary = { label: tm("installAll"), onClick: () => void installRecommended(), size: sizeText(lang, left) };
    secondary = { label: mode === "overlay" ? tm("close") : tm("later"), onClick: () => void leave() };
  }
  const primaryRef = useRef(primary);
  primaryRef.current = primary;

  // Enter = the primary action, Esc closes the overlay
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const tgt = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === "Enter" && !(tgt && tgt.closest("button, a, input, textarea, select"))) {
        e.preventDefault();
        primaryRef.current.onClick?.();
      } else if (e.key === "Escape" && mode === "overlay") {
        e.preventDefault();
        void leave();
      } else if (e.key === "Tab" && mode === "overlay" && root.current) {
        // over Home or the workspace: Tab stays on this screen
        const f = [...root.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")].filter((el) => el.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        const inside = root.current.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, leave]);

  let index = 0;
  const card = (id: ComponentId) => {
    const meta = CATALOG.find((m) => m.id === id)!;
    const info = snap.byId[id];
    return (
      <ComponentCard
        key={id}
        info={info}
        meta={meta}
        index={index++}
        queued={snap.queued.includes(id)}
        onInstall={() => (meta.group === "need" && busy ? void installMany([id]) : void installComponent(id))}
        onCancel={() => void cancelComponent(id)}
      />
    );
  };

  return (
    <div
      ref={root}
      className="gs"
      data-mode={mode}
      data-hold={holdEntrance || undefined}
      data-state={emblem}
      role={mode === "overlay" ? "dialog" : "region"}
      aria-modal={mode === "overlay" || undefined}
      aria-label={tm("region")}
    >
      <div className="gs-ambient" aria-hidden="true" />
      <div className="gs-grain" aria-hidden="true" />
      <header className="gs-bar">
        {mode === "overlay" && <IconButton icon="close" label={tm("close")} onClick={() => void leave()} className="gs-close" />}
      </header>

      <div className="gs-scroll" data-scroll="">
        <div className="gs-col">
          <section className="gs-hero">
            <Emblem state={emblem} ticks={ticks} introTarget={mode === "boot"} />
            <h1 ref={heading} className="gs-title" tabIndex={-1}>
              <span key={title} className="gs-title-in">
                {title}
              </span>
            </h1>
            <p key={sub} className="gs-sub">
              {sub}
            </p>
            <ul className="gs-trust" aria-label={tm("honest", { path: where })}>
              <li>
                <Icon name="lock" size={14} />
                {tm("trust.official")}
              </li>
              <li>
                <Icon name="folder" size={14} />
                {/* the plain words; the exact folder is in the tooltip and in the note under the list */}
                <span title={where}>{tm("trust.folderPlain")}</span>
              </li>
              <li>
                <Icon name="checkCircle" size={14} />
                {tm("trust.nothing")}
              </li>
            </ul>
          </section>

          <h2 className="gs-group" style={{ ["--i" as string]: 0 } as CSSProperties}>
            {tm("group.need")}
          </h2>
          <ul className="gs-list" role="list">
            {needMeta.map((m) => card(m.id))}
          </ul>
          <h2 className="gs-group" style={{ ["--i" as string]: needMeta.length } as CSSProperties}>
            {tm("group.optional")}
          </h2>
          <ul className="gs-list" role="list">
            {optMeta.map((m) => card(m.id))}
          </ul>

          <p className="gs-honest" style={{ ["--i" as string]: CATALOG.length } as CSSProperties}>
            {tm("honest.remove")}
          </p>
        </div>
      </div>

      <footer className="gs-foot">
        <div className="gs-foot-in">
          <div className="gs-overall" data-busy={busy || undefined}>
            <div
              className="gs-overall-bar"
              role="progressbar"
              aria-label={tm("title")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(overall * 100)}
              aria-valuetext={tm("overall", { done: needDone, n: needItems.length })}
            >
              <i style={{ transform: `scaleX(${overall})` }} />
            </div>
            <p className="gs-overall-text g-num">
              <span>{tm("overall", { done: needDone, n: needItems.length })}</span>
              {!allNeedDone && left > 0 && <span className="gs-overall-left"> · {tm("overall.left", { size: sizeText(lang, left) })}</span>}
              {busy && <span className="gs-overall-pct"> · {fmt.formatPercent(lang, Math.floor(overall * 100))}</span>}
            </p>
          </div>
          <div className="gs-actions">
            {secondary && (
              <Button variant="ghost" size="l" onClick={secondary.onClick} className="gs-secondary">
                {secondary.label}
              </Button>
            )}
            <Button
              variant={primary.progress !== undefined ? "secondary" : "primary"}
              size="l"
              onClick={primary.onClick}
              aria-disabled={primary.progress !== undefined || undefined}
              aria-busy={primary.progress !== undefined || undefined}
              className="gs-primary g-num"
              data-progress={primary.progress !== undefined || undefined}
              data-ready={done || undefined}
              style={primary.progress !== undefined ? ({ ["--gs-p" as string]: primary.progress } as CSSProperties) : undefined}
            >
              {primary.label}
              {primary.size && <span className="gs-primary-size g-num">{tm("size", { size: primary.size })}</span>}
            </Button>
          </div>
        </div>
      </footer>
      <div className="g-sr" aria-live="polite" role="status">
        {live}
      </div>
    </div>
  );
}
