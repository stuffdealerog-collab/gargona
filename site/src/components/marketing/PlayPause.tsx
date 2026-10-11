/** Pause / play for looping animations (WCAG 2.2.2: moving content longer than 5 s can be paused). */
import { useI18n } from "../../i18n/index.tsx";

/** `inert`: a stand-in on a poster (not focusable, not clickable) until the animation code is loaded. */
export function PlayPause({ playing, onToggle, compact, inert }: { playing: boolean; onToggle: () => void; compact?: boolean; inert?: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`mk-playpause${compact ? " mk-playpause--compact" : ""}`}
      onClick={onToggle}
      disabled={inert}
      tabIndex={inert ? -1 : undefined}
      aria-label={playing ? t("anim.pauseLabel") : t("anim.playLabel")}
    >
      {playing ? (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="2.5" y="2" width="2.4" height="8" rx=".6" fill="currentColor" />
          <rect x="7.1" y="2" width="2.4" height="8" rx=".6" fill="currentColor" />
        </svg>
      ) : (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
        </svg>
      )}
      {!compact && <span>{playing ? t("anim.pause") : t("anim.play")}</span>}
    </button>
  );
}
