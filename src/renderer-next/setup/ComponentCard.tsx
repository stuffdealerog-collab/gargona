// One component on «Подготовка студии»: glyph, name, what it gives, size and state. The card that
// installs gets a comet on its border whose head stands where the download is (ВЗ.28: it moves only
// with the download, at most once a second) and a 2 px progress strand; a finished card flips its glyph
// tile to a check; a failed one says why and offers «Повторить».
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { fmt, useLang } from "../i18n";
import { Icon } from "../icons";
import { Button, IconButton, Pill } from "../ui";
import type { ComponentMeta } from "./catalog";
import { sm } from "./messages";
import { nextStep, stepOf } from "./stepped";
import { componentBenefit, componentName, componentSource, errorText, progressOf, sizeText, stageText } from "./text";
import type { ComponentInfo } from "./types";

export interface ComponentCardProps {
  info: ComponentInfo;
  meta: ComponentMeta;
  queued: boolean;
  /** stagger index for the entrance */
  index: number;
  onInstall: () => void;
  onCancel: () => void;
}

/** Tail layers, longest first: dash length (% of the perimeter) and opacity give a smooth falloff. */
const TAIL = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * The share of the download the comet shows: whole per-mille steps, updated at most once a second
 * (rule Х3: progress changes only on events, never by a timer, and not more often than once a second).
 */
export function useSteppedProgress(p: number | undefined, everyMs = 1000): number {
  const [shown, setShown] = useState(() => (p === undefined ? 0 : stepOf(p)));
  const last = useRef(0);
  useEffect(() => {
    const step = nextStep(shown, p, last.current, Date.now(), everyMs);
    if (!step) return undefined;
    const t = window.setTimeout(() => {
      last.current = Date.now();
      setShown(step.value);
    }, step.wait);
    return () => window.clearTimeout(t);
  }, [p, shown, everyMs]);
  return shown;
}

/**
 * The comet: stacked dashes on the card's border, heads aligned at `progress` (0…1) of the perimeter.
 * It stands still until the download moves; a download without a size keeps it at the start.
 */
export function Comet({ progress = 0 }: { progress?: number }) {
  return (
    <svg className="gs-comet" aria-hidden="true" focusable="false" data-head={Math.round(progress * 1000)} style={{ ["--gs-head" as string]: progress * 100 } as CSSProperties}>
      <rect className="gs-comet-rest" pathLength={100} />
      <rect className="gs-comet-glow" pathLength={100} />
      {TAIL.map((_, i) => (
        <rect key={i} className="gs-comet-t" data-t={i} pathLength={100} />
      ))}
      <rect className="gs-comet-head" pathLength={100} />
    </svg>
  );
}

export function Glyph({ meta, flipped, tone }: { meta: ComponentMeta; flipped: boolean; tone: "ok" | "neutral" }) {
  return (
    <span className="gs-glyph" data-flipped={flipped || undefined} data-tone={tone} aria-hidden="true">
      <span className="gs-glyph-in">
        <span className="gs-glyph-face gs-glyph-front">
          {typeof meta.glyph === "string" ? <Icon name={meta.glyph} size={20} /> : <b className="gs-glyph-letters">{meta.glyph.letters}</b>}
        </span>
        <span className="gs-glyph-face gs-glyph-back">
          <Icon name="check" size={20} />
        </span>
      </span>
    </span>
  );
}

/** «Скачиваю 42 МБ из 95» that slides up when the stage changes. */
function StageLine({ text, stageKey }: { text: string; stageKey: string }) {
  return (
    <span className="gs-stage" aria-hidden="true">
      <span key={stageKey} className="gs-stage-in">
        {text}
      </span>
    </span>
  );
}

/** Remember that this card just finished, for the one-shot ring (not on mount). */
function useJustDone(state: ComponentInfo["state"]): boolean {
  const prev = useRef(state);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const was = prev.current;
    prev.current = state;
    if (was === "installing" && (state === "ready" || state === "external")) {
      setFlash(true);
      const t = window.setTimeout(() => setFlash(false), 1600);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [state]);
  return flash;
}

export function ComponentCard({ info, meta, queued, index, onInstall, onCancel }: ComponentCardProps) {
  const tm = sm.useT();
  const lang = useLang();
  const name = componentName(tm, info.id);
  const installing = info.state === "installing";
  const usable = info.state === "ready" || info.state === "external";
  const p = progressOf(info);
  const stage = installing ? stageText(tm, lang, info) : "";
  const justDone = useJustDone(info.state);
  const head = useSteppedProgress(installing ? p : undefined);
  const failed = info.state === "error" && info.errorCode !== "cancelled";
  // a cancelled install comes back as «missing» with errorCode "cancelled"
  const cancelled = !installing && !usable && info.errorCode === "cancelled";
  const size = sizeText(lang, info.total && info.stage === "download" ? info.total : info.sizeHint);
  const meta2 = [componentSource(tm, info.id), info.version ? tm("version", { v: info.version }) : null].filter(Boolean).join(" · ");
  const state = queued && !installing ? "queued" : info.state;

  let end: ReactNode;
  if (installing) {
    end = (
      <>
        <StageLine text={stage} stageKey={`${info.stage ?? "start"}`} />
        {p !== undefined && <span className="gs-pct g-num">{fmt.formatPercent(lang, Math.floor(p * 100))}</span>}
        <IconButton icon="close" size="s" label={tm("cancelOf", { name })} onClick={onCancel} />
      </>
    );
  } else if (queued) {
    end = (
      <>
        <span className="gs-queued">{tm("st.queued")}</span>
        <IconButton icon="close" size="s" label={tm("cancelOf", { name })} onClick={onCancel} />
      </>
    );
  } else if (info.state === "ready") {
    end = (
      <Pill tone="ok" className="gs-state-pill">
        {tm("st.ready")}
      </Pill>
    );
  } else if (info.state === "external") {
    end = (
      <Pill className="gs-state-pill" data-dot="">
        {info.source === "dev" ? tm("st.dev") : tm("st.external")}
      </Pill>
    );
  } else if (failed) {
    end = (
      <Button size="s" icon="refresh" onClick={onInstall}>
        {tm("retry")}
      </Button>
    );
  } else {
    end = (
      <>
        <span className="gs-size g-num">{tm("size", { size })}</span>
        <Button size="s" onClick={onInstall} aria-label={`${tm("install")}: ${name}`}>
          {tm("install")}
        </Button>
      </>
    );
  }

  return (
    <li
      className="gs-card"
      data-state={state}
      data-just-done={justDone || undefined}
      data-group={meta.group}
      style={{ ["--i" as string]: index } as CSSProperties}
      aria-busy={installing || undefined}
    >
      {installing && <Comet progress={p === undefined ? 0 : head} />}
      <Glyph meta={meta} flipped={usable} tone={info.state === "ready" ? "ok" : "neutral"} />
      <div className="gs-card-main">
        <div className="gs-card-title">
          <span className="gs-card-name">{name}</span>
          {info.required && <span className="gs-req">{tm("required")}</span>}
        </div>
        <p className="gs-card-desc">{componentBenefit(tm, info.id)}</p>
        {failed ? (
          <p className="gs-card-err" role="alert">
            <Icon name="warning" size={14} />
            <span>{errorText(tm, lang, info)}</span>
          </p>
        ) : cancelled ? (
          <p className="gs-card-meta">{errorText(tm, lang, info)}</p>
        ) : (
          <p className="gs-card-meta">{meta2}</p>
        )}
      </div>
      <div className="gs-card-end">{end}</div>
      {/* always in the layout (hidden at rest): starting an install never makes the card grow */}
      {(() => {
        const shown = installing || (queued && !usable);
        return (
        <div
          className="gs-track"
          role={shown ? "progressbar" : undefined}
          aria-hidden={shown ? undefined : true}
          data-hidden={shown ? undefined : ""}
          aria-label={tm("progressOf", { name, stage: installing ? stage : tm("st.queued") })}
          aria-valuemin={p === undefined ? undefined : 0}
          aria-valuemax={p === undefined ? undefined : 100}
          aria-valuenow={p === undefined ? undefined : Math.round(p * 100)}
          aria-valuetext={installing ? stage : tm("st.queued")}
          data-indeterminate={installing && p === undefined ? "" : undefined}
          data-idle={!installing || undefined}
        >
          <i style={{ transform: `scaleX(${installing ? p ?? 0 : 0})` }} />
        </div>
        );
      })()}
    </li>
  );
}
