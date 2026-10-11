// Small status in the workspace toolbar and on Home's top bar (one at a time, by priority):
//   1. «Обновление 1.2.0 готово · Перезапустить» — neutral pill (not lilac: Claude did not do it);
//      saves the project (projects.saveNow), then updates.install().
//   2. a component downloading in the background — a quiet ring + «Компоненты · 42 %» (opens Settings).
//   3. an update downloading — a quiet ring + «Обновление · 42 %».
// And «FFmpeg не установлен — Установить» for Home (FfmpegNotice).
import { fmt, useLang } from "../i18n";
import { Icon } from "../icons";
import { Button, Tooltip } from "../ui";
import { isUsable } from "./catalog";
import { sm } from "./messages";
import { restartToUpdate, useComponents, useUpdate } from "./store";
import { componentName, progressOf, stageText } from "./text";

/** A 14 px progress ring (quiet progress, §3.9: a filling bar, no spinners). */
export function MiniRing({ value }: { value: number | undefined }) {
  const v = Math.max(0, Math.min(1, value ?? 0));
  return (
    <svg className="gs-ring" viewBox="0 0 16 16" width={14} height={14} aria-hidden="true" data-indeterminate={value === undefined || undefined}>
      <circle cx="8" cy="8" r="6" className="gs-ring-track" />
      <circle cx="8" cy="8" r="6" className="gs-ring-fill" pathLength={100} style={{ strokeDasharray: `${(value === undefined ? 0.28 : v) * 100} 100` }} />
    </svg>
  );
}

export interface SetupStatusProps {
  /** icon and percent only (narrow toolbar) */
  compact?: boolean;
  /** Settings › Компоненты */
  onOpenComponents?: () => void;
  /** Settings › О программе */
  onOpenAbout?: () => void;
  className?: string;
}

export function SetupStatus({ compact, onOpenComponents, onOpenAbout, className }: SetupStatusProps) {
  const tm = sm.useT();
  const lang = useLang();
  const upd = useUpdate();
  const comps = useComponents();
  const info = upd.info;

  if (info.state === "ready") {
    const text = info.version ? tm("upd.ready", { v: info.version }) : tm("upd.readyNoV");
    return (
      <Tooltip label={tm("upd.tip.ready")}>
        <button
          type="button"
          className={["gs-pill", className].filter(Boolean).join(" ")}
          data-compact={compact || undefined}
          data-busy={upd.restarting || undefined}
          aria-label={`${text}. ${tm("upd.restart")}`}
          aria-busy={upd.restarting || undefined}
          onClick={() => void restartToUpdate()}
        >
          <Icon name="refresh" size={14} />
          {!compact && <span className="gs-pill-text">{upd.restarting ? tm("upd.restarting") : text}</span>}
          {!compact && !upd.restarting && <span className="gs-pill-sep" aria-hidden="true" />}
          {!upd.restarting && <span className="gs-pill-act">{tm("upd.restart")}</span>}
        </button>
      </Tooltip>
    );
  }

  const active = comps.active.map((id) => comps.byId[id]);
  if (active.length) {
    const c = active[0];
    // the running one's own bar; the tooltip names it and its stage
    const p = progressOf(c);
    const all = p ?? 0;
    const pct = fmt.formatPercent(lang, Math.floor(all * 100));
    const tip = tm("chip.tip", { name: componentName(tm, c.id), stage: stageText(tm, lang, c) });
    return (
      <Tooltip label={tip}>
        <button
          type="button"
          className={["gs-chip", className].filter(Boolean).join(" ")}
          data-compact={compact || undefined}
          aria-label={`${tm("chip", { p: pct })}. ${tip}`}
          onClick={onOpenComponents}
        >
          <MiniRing value={p === undefined ? undefined : all} />
          <span className="gs-chip-text g-num">{compact ? pct : tm("chip", { p: pct })}</span>
        </button>
      </Tooltip>
    );
  }

  if (info.state === "downloading") {
    const pct = fmt.formatPercent(lang, Math.floor((info.progress ?? 0) * 100));
    return (
      <Tooltip label={tm("upd.tip.downloading")}>
        <button type="button" className={["gs-chip", className].filter(Boolean).join(" ")} data-compact={compact || undefined} aria-label={`${tm("upd.downloading", { p: pct })}. ${tm("upd.tip.downloading")}`} onClick={onOpenAbout}>
          <MiniRing value={info.progress} />
          <span className="gs-chip-text g-num">{compact ? pct : tm("upd.downloading", { p: pct })}</span>
        </button>
      </Tooltip>
    );
  }
  return null;
}

/** Home: «FFmpeg не установлен — без него… · Установить» (or its progress while it installs). */
export function FfmpegNotice({ onInstall }: { onInstall: () => void }) {
  const tm = sm.useT();
  const lang = useLang();
  const snap = useComponents();
  const c = snap.byId.ffmpeg;
  if (!snap.loaded || !snap.available || isUsable(c)) return null;
  if (c.state === "installing") {
    const p = progressOf(c);
    return (
      <p className="gs-notice" role="status" data-busy="">
        <MiniRing value={p} />
        <span className="g-num">{tm("notice.installing", { p: fmt.formatPercent(lang, Math.floor((p ?? 0) * 100)) })}</span>
      </p>
    );
  }
  return (
    <p className="gs-notice" role="status">
      <Icon name="warning" size={16} />
      <span>{tm("notice.ffmpeg")}</span>
      <Button variant="link" size="s" onClick={onInstall}>
        {tm("notice.install")}
      </Button>
    </p>
  );
}
